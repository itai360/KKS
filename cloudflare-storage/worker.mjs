import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  createStore, MAX_REQUEST_BYTES, InvalidArgumentsError, PayloadTooLargeError,
  StorageUnavailableError, StorageNotInitializedError
} from './store.mjs';

const keys = new Map();
const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...headers
  }
});

export async function authorized(request, env, verificationKey) {
  const { VERCEL_TEAM_SLUG: slug, VERCEL_TEAM_ID: team, VERCEL_PROJECT_ID: project } = env;
  const environment = env.KKS_VERCEL_ENVIRONMENT || 'production';
  if (!slug || !team || !project || !/^[a-zA-Z0-9-]+$/.test(slug) ||
      !['production', 'preview'].includes(environment)) return false;
  const authorization = request.headers.get('authorization') || '';
  if (authorization.length > 16384) return false;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization);
  if (!match) return false;
  const issuer = 'https://oidc.vercel.com/' + slug;
  try {
    if (!verificationKey) {
      if (!keys.has(issuer)) keys.set(issuer, createRemoteJWKSet(new URL(issuer + '/.well-known/jwks')));
      verificationKey = keys.get(issuer);
    }
    const { payload } = await jwtVerify(match[1], verificationKey, {
      issuer, audience: 'https://vercel.com/' + slug, algorithms: ['RS256'],
      requiredClaims: ['exp', 'owner_id', 'project_id', 'environment']
    });
    return payload.owner_id === team && payload.project_id === project && payload.environment === environment;
  } catch { return false; }
}

async function readJson(request) {
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))) {
    throw new InvalidArgumentsError('invalid content length');
  }
  if (length !== null && Number(length) > MAX_REQUEST_BYTES) throw new PayloadTooLargeError('payload too large');
  if (!request.body) throw new InvalidArgumentsError('missing body');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new PayloadTooLargeError('payload too large');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) throw error;
    throw new InvalidArgumentsError('bad request');
  } finally {
    reader.releaseLock();
  }
}

// The optional verification key is only a test seam; the deployed default
// always resolves the pinned Vercel issuer's JWKS over HTTPS.
export function createWorker({ verificationKey, storeOptions = {} } = {}) {
  return {
    async fetch(request, env) {
      if (request.method !== 'POST') return reply(405, { message: 'method not allowed' }, { Allow: 'POST' });
      if (!(await authorized(request, env, verificationKey))) return reply(401, { message: 'unauthorized' });
      let operation;
      try {
        const body = await readJson(request);
        if (!body || typeof body.fn !== 'string' ||
            (body.args != null && (typeof body.args !== 'object' || Array.isArray(body.args)))) {
          throw new InvalidArgumentsError('bad request');
        }
        const ops = createStore(env.KKS_BUCKET, { ...storeOptions, allowEmpty: env.KKS_ALLOW_EMPTY === 'true' });
        if (!Object.hasOwn(ops, body.fn)) return reply(404, { message: 'unknown operation' });
        operation = body.fn;
        return reply(200, await ops[operation](body.args ?? {}));
      } catch (error) {
        if (error instanceof PayloadTooLargeError) return reply(413, { message: 'payload too large' });
        if (error instanceof InvalidArgumentsError) return reply(400, { message: 'bad request' });
        // Log only a fixed category and an allowlisted operation, never request
        // data, file names, authorization tokens, error messages or DB contents.
        console.error(JSON.stringify({ event: 'kks_storage_error', operation, unavailable: error instanceof StorageUnavailableError }));
        if (error instanceof StorageNotInitializedError) {
          return reply(503, { message: 'storage not initialized' }, { 'Retry-After': '1' });
        }
        if (error instanceof StorageUnavailableError) {
          return reply(503, { message: 'storage temporarily unavailable' }, { 'Retry-After': '1' });
        }
        return reply(500, { message: 'storage error' });
      }
    }
  };
}

export default createWorker();
