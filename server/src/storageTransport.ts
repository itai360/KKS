// Bounded calls to the shared storage service. A stalled network request must
// never hold the per-instance SQLite queue until Vercel's 300-second limit.
//
// Reads can be repeated safely. Mutations cannot: a write may have committed
// even when its acknowledgement was lost, so the caller must reconcile it.
const READ_OPERATIONS = new Set(['kks_fetch', 'kks_version', 'kks_load', 'kks_get_file']);
const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

/** a read: until the answer starts - a stalled connection is given up quickly, and tried once more */
export const STORAGE_READ_TIMEOUT_MS = 4_500;
/** a read's answer itself, once it started: the whole database, or an uploaded file, coming down */
export const STORAGE_BODY_TIMEOUT_MS = 30_000;
/** a write, start to end (its answer comes only after what was sent is kept) */
export const STORAGE_WRITE_TIMEOUT_MS = 20_000;
/** an uploaded file (up to MAX_UPLOAD_MB) going up */
export const STORAGE_UPLOAD_TIMEOUT_MS = 60_000;

class StorageHttpError extends Error {
  constructor(public readonly status: number, operation: string, body: string) {
    super(`storage ${operation} failed (${status}): ${body.slice(0, 300)}`);
    this.name = 'StorageHttpError';
  }
}

const retryable = (error: unknown): boolean =>
  (error instanceof StorageHttpError && TRANSIENT_STATUSES.has(error.status)) ||
  error instanceof TypeError ||
  (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name));

export interface StorageRequestOptions {
  fetcher?: typeof fetch;
  readTimeoutMs?: number;
  bodyTimeoutMs?: number;
  writeTimeoutMs?: number;
  retryDelayMs?: number;
}

/**
 * A read is bounded twice: until its answer starts (short - a stalled connection
 * is the failure seen), then while the answer comes down (long enough for the
 * whole database or a file). A transient read gets one retry. A write is
 * bounded start to end, and never retried blindly, because the first attempt
 * may already have committed (including compare-and-swap saves).
 */
export async function storageRequest<T>(
  url: string,
  operation: string,
  headers: Record<string, string>,
  body: string,
  options: StorageRequestOptions = {},
): Promise<T> {
  const readOnly = READ_OPERATIONS.has(operation);
  const attempts = readOnly ? 2 : 1;
  const upload = operation === 'kks_put_file';
  const timeoutMs = readOnly
    ? (options.readTimeoutMs ?? STORAGE_READ_TIMEOUT_MS)
    : (options.writeTimeoutMs ?? (upload ? STORAGE_UPLOAD_TIMEOUT_MS : STORAGE_WRITE_TIMEOUT_MS));
  const bodyMs = options.bodyTimeoutMs ?? STORAGE_BODY_TIMEOUT_MS;
  const request = options.fetcher ?? globalThis.fetch;

  for (let i = 0; i < attempts; i++) {
    const controller = new AbortController();
    let timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await request(url, { method: 'POST', headers, body, signal: controller.signal });
      // a read's answer started: the time for the rest of it
      if (readOnly) {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), bodyMs);
      }
      const text = await response.text();
      if (!response.ok) throw new StorageHttpError(response.status, operation, text);
      return (text ? JSON.parse(text) : null) as T;
    } catch (error) {
      if (!readOnly || i === attempts - 1 || !retryable(error)) throw error;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((resolve) => setTimeout(resolve, options.retryDelayMs ?? 150));
  }
  throw new Error('storage retry exhausted');
}
