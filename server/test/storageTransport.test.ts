import { describe, expect, it, vi } from 'vitest';
import { storageRequest } from '../src/storageTransport';

const options = (fetcher: typeof fetch, timeoutMs = 30, bodyTimeoutMs = timeoutMs) => ({
  fetcher, readTimeoutMs: timeoutMs, bodyTimeoutMs, writeTimeoutMs: timeoutMs, retryDelayMs: 0,
});
const call = (operation: string, fetcher: typeof fetch, ms = 30) =>
  storageRequest<unknown>('https://store.example.invalid', operation, { Authorization: 'Bearer opaque' }, '{}', options(fetcher, ms));

describe('bounded cloud storage transport', () => {
  it('reads the JSON RPC response without changing its shape', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ version: 8, data: 'base64' }), { status: 200 }));
    await expect(call('kks_fetch', fetcher as typeof fetch)).resolves.toEqual({ version: 8, data: 'base64' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1]?.method).toBe('POST');
    expect(fetcher.mock.calls[0][1]?.signal).toBeDefined();
  });

  it('retries a safe read after a transient socket failure', async () => {
    let count = 0;
    const fetcher = vi.fn(async () => {
      count++;
      if (count === 1) throw new TypeError('socket closed');
      return new Response('6', { status: 200 });
    }) as typeof fetch;
    await expect(call('kks_version', fetcher)).resolves.toBe(6);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('retries a safe read after a transient service failure', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('temporarily unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response('null', { status: 200 })) as typeof fetch;
    await expect(call('kks_get_file', fetcher)).resolves.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 401 or the 404 used for old-worker fallback', async () => {
    for (const status of [401, 404]) {
      const fetcher = vi.fn(async () => new Response('no', { status })) as typeof fetch;
      await expect(call('kks_fetch', fetcher)).rejects.toThrow(`(${status})`);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it('aborts a blocked read then retries it just once', async () => {
    const fetcher = vi.fn((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }),
      )) as typeof fetch;
    await expect(call('kks_fetch', fetcher, 12)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('bounds response body consumption, not just the initial fetch', async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      new Response(new ReadableStream({
        start(controller) {
          init!.signal!.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')), { once: true });
        },
      }))) as typeof fetch;
    await expect(call('kks_load', fetcher, 12)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('gives a long answer (the whole database coming down) more time than its start', async () => {
    const fetcher = vi.fn(async () =>
      new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"version": 9, "data": "'));
          // the rest comes after the time allowed for the answer to start - within the time for the answer itself
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode('abc"}'));
            controller.close();
          }, 40);
        },
      }))) as typeof fetch;
    const out = storageRequest<unknown>('https://store.example.invalid', 'kks_fetch', {}, '{}', options(fetcher, 15, 500));
    await expect(out).resolves.toEqual({ version: 9, data: 'abc' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not retry a write when its acknowledgement might have been lost', async () => {
    const fetcher = vi.fn(async () => { throw new TypeError('connection closed after commit'); }) as typeof fetch;
    await expect(call('kks_save', fetcher)).rejects.toThrow('connection closed');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not automatically retry file upload or deletion after an HTTP 503', async () => {
    for (const fn of ['kks_put_file', 'kks_delete_file']) {
      const fetcher = vi.fn(async () => new Response('unavailable', { status: 503 })) as typeof fetch;
      await expect(call(fn, fetcher)).rejects.toThrow('(503)');
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it('bounds writes and does not replay them after timeout', async () => {
    const fetcher = vi.fn((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }),
      )) as typeof fetch;
    await expect(call('kks_save', fetcher, 12)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('keeps a successful compare-and-swap response as a boolean', async () => {
    const fetcher = vi.fn(async () => new Response('false', { status: 200 })) as typeof fetch;
    await expect(call('kks_save', fetcher)).resolves.toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
