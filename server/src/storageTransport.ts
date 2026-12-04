// Bounded calls to the shared storage service. A stalled network request must
// never hold the per-instance SQLite queue until Vercel's 300-second limit.
//
// Reads can be repeated safely. Mutations cannot: a write may have committed
// even when its acknowledgement was lost, so the caller must reconcile it.
const READ_OPERATIONS = new Set(['kks_fetch', 'kks_version', 'kks_load', 'kks_get_file']);
const TRANSIENT_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export const STORAGE_READ_TIMEOUT_MS = 4_500;
export const STORAGE_WRITE_TIMEOUT_MS = 15_000;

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
  writeTimeoutMs?: number;
  retryDelayMs?: number;
}

/**
 * The timeout covers both sending the request and consuming the response.
 * A transient read gets one retry. Writes (including compare-and-swap saves)
 * never retry blindly because the first attempt may already have committed.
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
  const timeoutMs = readOnly ? (options.readTimeoutMs ?? STORAGE_READ_TIMEOUT_MS) : (options.writeTimeoutMs ?? STORAGE_WRITE_TIMEOUT_MS);
  const request = options.fetcher ?? globalThis.fetch;

  for (let i = 0; i < attempts; i++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await request(url, { method: 'POST', headers, body, signal: controller.signal });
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
