// Compatibility endpoint for Vercel deployments that still contain the old
// Supabase URL. Cloudflare is the only live store after the cutover.
// Deploy with verify_jwt=false: the caller has a Vercel OIDC token, verified
// here and again by the fixed Cloudflare destination. No database access.

import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'npm:jose@5.9.6';

const TEAM_SLUG = 'itais-projects-603c58d7';
const TEAM_ID = 'team_Jw27U4jTQuFt07RXg5GQd0y8';
const PROJECT_ID = 'prj_DmKG343Z44xA1dJHbNqmVNjxIS1c';
const ISSUER = `https://oidc.vercel.com/${TEAM_SLUG}`;
const DESTINATION = 'https://kks-store.ccon-app.workers.dev';
// Match cloudflare-storage/store.mjs, including its JSON envelope allowance.
const MAX_BODY_BYTES = 8 * 1024 * 1024 + 16 * 1024;
const jwks = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`), { timeoutDuration: 5000 });

const json = (status: number, message: string, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify({ message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });

class InvalidBodyError extends Error {}
class BodyTooLargeError extends Error {}

function deadline(parent: AbortSignal, milliseconds: number) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.addEventListener('abort', abort, { once: true });
  if (parent.aborted) abort();
  const timer = setTimeout(abort, milliseconds);
  return {
    signal: controller.signal,
    close() {
      clearTimeout(timer);
      parent.removeEventListener('abort', abort);
    },
  };
}

// Count bytes as they arrive, including chunked bodies and misleading length
// headers. Buffer only the bounded raw bytes; never parse or reserialize RPCs.
async function readBody(
  body: ReadableStream<Uint8Array> | null,
  length: string | null,
  signal: AbortSignal,
): Promise<ArrayBuffer | null> {
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) {
    void body?.cancel().catch(() => {});
    throw new InvalidBodyError();
  }
  if (length !== null && Number(length) > MAX_BODY_BYTES) {
    void body?.cancel().catch(() => {});
    throw new BodyTooLargeError();
  }
  if (!body) return null;
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes.buffer;
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

type ForwarderOptions = {
  verificationKey?: JWTVerifyGetKey;
  fetcher?: typeof fetch;
  requestTimeoutMs?: number;
  upstreamTimeoutMs?: number;
};

// Injection is used only by offline tests. The deployed handler below always
// uses the pinned Vercel JWKS, fixed destination and the standard fetch API.
export function createForwarder({
  verificationKey = jwks,
  fetcher = fetch,
  requestTimeoutMs = 10_000,
  // A save can retry HEAD, PUT and ambiguous-write readback in sequence.
  // Their combined waits can approach 50 seconds; allow response margin.
  upstreamTimeoutMs = 60_000,
}: ForwarderOptions = {}) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return json(405, 'method not allowed', { Allow: 'POST' });
    const authorization = req.headers.get('authorization') ?? '';
    const match = authorization.length <= 16384 ? /^Bearer\s+(\S+)$/i.exec(authorization) : null;
    if (!match) return json(401, 'unauthorized');
    try {
      const { payload } = await jwtVerify(match[1], verificationKey, {
        issuer: ISSUER,
        audience: `https://vercel.com/${TEAM_SLUG}`,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'owner_id', 'project_id', 'environment'],
      });
      if (payload.owner_id !== TEAM_ID || payload.project_id !== PROJECT_ID || payload.environment !== 'production') {
        return json(401, 'unauthorized');
      }
    } catch {
      return json(401, 'unauthorized');
    }

    const incoming = deadline(req.signal, requestTimeoutMs);
    let body: ArrayBuffer | null;
    try {
      body = await readBody(req.body, req.headers.get('content-length'), incoming.signal);
      if (!body) return json(400, 'bad request');
    } catch (error) {
      if (incoming.signal.aborted) return json(408, 'request timed out');
      if (error instanceof BodyTooLargeError) return json(413, 'payload too large');
      return json(400, 'bad request');
    } finally {
      incoming.close();
    }

    const upstream = deadline(req.signal, upstreamTimeoutMs);
    try {
      const headers = new Headers({ Authorization: authorization });
      const contentType = req.headers.get('content-type');
      if (contentType !== null) headers.set('Content-Type', contentType);
      const response = await fetcher(DESTINATION, {
        method: 'POST', headers, body, signal: upstream.signal,
        // Never send the bearer token to a redirect target. Do not retry here:
        // a lost write response does not prove that its operation was not saved.
        redirect: 'error',
      });
      const result = await readBody(response.body, response.headers.get('content-length'), upstream.signal);
      const responseHeaders = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      for (const name of ['Content-Type', 'Retry-After']) {
        const value = response.headers.get(name);
        if (value !== null) responseHeaders.set(name, value);
      }
      return new Response(result, { status: response.status, statusText: response.statusText, headers: responseHeaders });
    } catch {
      return upstream.signal.aborted ? json(504, 'storage request timed out') : json(502, 'storage unavailable');
    } finally {
      upstream.close();
    }
  };
}

Deno.serve(createForwarder());
