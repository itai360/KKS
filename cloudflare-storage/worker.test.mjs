import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createWorker } from './worker.mjs';
import { MAX_REQUEST_BYTES, STATE_KEY } from './store.mjs';

const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
const publicJwk = await exportJWK(publicKey);
const verificationKey = createLocalJWKSet({ keys: [{ ...publicJwk, kid: 'test', alg: 'RS256', use: 'sig' }] });
const worker = createWorker({ verificationKey, storeOptions: { sleep: async () => {}, random: () => 0 } });
const config = {
  VERCEL_TEAM_SLUG: 'test-team', VERCEL_TEAM_ID: 'team_test', VERCEL_PROJECT_ID: 'prj_test'
};

class Bucket {
  objects = new Map();
  serial = 0;
  accesses = 0;
  async head(key) { this.accesses++; return this.objects.get(key) ?? null; }
  async get(key) { this.accesses++; return this.objects.get(key) ?? null; }
  async put(key, body, options = {}) {
    this.accesses++;
    const old = this.objects.get(key), h = options.onlyIf;
    if (h?.get('If-None-Match') === '*' && old) return null;
    if (h?.has('If-Match') && h.get('If-Match') !== old?.httpEtag) return null;
    const object = {
      httpEtag: '"' + (++this.serial) + '"', customMetadata: options.customMetadata,
      size: Buffer.byteLength(body), json: async () => JSON.parse(body), text: async () => body
    };
    this.objects.set(key, object);
    return object;
  }
  async delete(key) { this.accesses++; this.objects.delete(key); }
}
async function environment(overrides = {}) {
  const bucket = new Bucket();
  await bucket.put(STATE_KEY, JSON.stringify({ version: 1, data: 'one' }), { customMetadata: { version: '1' } });
  bucket.accesses = 0;
  return { ...config, KKS_BUCKET: bucket, ...overrides };
}
async function token(overrides = {}, signingKey = privateKey, algorithm = 'RS256') {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: 'https://oidc.vercel.com/test-team', aud: 'https://vercel.com/test-team',
    owner_id: 'team_test', project_id: 'prj_test', environment: 'production',
    iat: now, exp: now + 600, ...overrides
  }).setProtectedHeader({ alg: algorithm, kid: 'test' }).sign(signingKey);
}
function request(body, jwt, extra = {}) {
  return new Request('https://kks-store.example/', {
    method: 'POST', headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body), ...extra
  });
}
async function call(env, fn, args = {}) {
  return worker.fetch(request({ fn, args }, await token()), env);
}

test('signed production requests preserve every RPC response shape', async () => {
  const env = await environment();
  let response = await call(env, 'kks_load');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [{ version: 1, data: 'one' }]);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(await (await call(env, 'kks_fetch', { p_have: 1 })).json(), { version: 1 });
  assert.equal(await (await call(env, 'kks_save', { p_expected: 1, p_data: 'two' })).json(), true);
  assert.equal(await (await call(env, 'kks_save', { p_expected: 1, p_data: 'stale' })).json(), false);
  assert.equal(await (await call(env, 'kks_put_file', { p_name: 'a', p_data: 'file' })).json(), null);
  assert.equal(await (await call(env, 'kks_get_file', { p_name: 'a' })).json(), 'file');
  assert.equal(await (await call(env, 'kks_delete_file', { p_name: 'a' })).json(), null);
  assert.equal(await (await call(env, 'kks_get_file', { p_name: 'a' })).json(), null);
});

test('OIDC rejects untrusted scope, issuer, audience, expiry, timing and missing claims', async () => {
  const env = await environment();
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [
    { owner_id: 'another-team' }, { project_id: 'another-project' }, { environment: 'preview' },
    { iss: 'https://attacker.example' }, { aud: 'https://attacker.example' },
    { exp: now - 10 }, { nbf: now + 60 }, { exp: undefined },
    { owner_id: undefined }, { project_id: undefined }, { environment: undefined }
  ]) {
    const response = await worker.fetch(request({ fn: 'kks_version' }, await token(claims)), env);
    assert.equal(response.status, 401, JSON.stringify(claims));
  }
  assert.equal(env.KKS_BUCKET.accesses, 0);
});

test('OIDC rejects invalid signatures and non-RS256 tokens', async () => {
  const env = await environment();
  const attacker = await generateKeyPair('RS256');
  for (const jwt of [
    await token({}, attacker.privateKey),
    await token({}, new Uint8Array(32).fill(7), 'HS256'),
    'malformed.token'
  ]) {
    assert.equal((await worker.fetch(request({ fn: 'kks_version' }, jwt), env)).status, 401);
  }
  assert.equal(env.KKS_BUCKET.accesses, 0);
});

test('preview is permitted only by explicit preview-only configuration', async () => {
  const env = await environment({ KKS_VERCEL_ENVIRONMENT: 'preview' });
  const preview = request({ fn: 'kks_version' }, await token({ environment: 'preview' }));
  assert.equal((await worker.fetch(preview, env)).status, 200);
  assert.equal((await call(env, 'kks_version')).status, 401);
  const invalid = await environment({ KKS_VERCEL_ENVIRONMENT: 'development' });
  assert.equal((await call(invalid, 'kks_version')).status, 401);
});

test('missing auth/config and unsupported methods never reach storage', async () => {
  const env = await environment();
  const noAuth = new Request('https://kks-store.example/', { method: 'POST', body: 'not json' });
  assert.equal((await worker.fetch(noAuth, env)).status, 401);
  const invalidConfig = { ...env, VERCEL_TEAM_SLUG: 'test-team/../../other' };
  assert.equal((await call(invalidConfig, 'kks_version')).status, 401);
  assert.equal((await call({ ...env, VERCEL_PROJECT_ID: '' }, 'kks_version')).status, 401);
  const response = await worker.fetch(new Request('https://kks-store.example/'), env);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('Allow'), 'POST');
  assert.equal(env.KKS_BUCKET.accesses, 0);
});

test('malformed JSON/arguments and inherited operation names are rejected', async () => {
  const env = await environment(), jwt = await token();
  for (const body of ['{', null, [], {}, { fn: 1 }, { fn: 'kks_version', args: [] }, { fn: 'kks_version', args: 5 }]) {
    const response = await worker.fetch(request(body, jwt), env);
    assert.equal(response.status, 400);
  }
  for (const fn of ['constructor', '__proto__', 'toString', 'missing']) {
    assert.equal((await worker.fetch(request({ fn }, jwt), env)).status, 404);
  }
  assert.equal((await call(env, 'kks_save', { p_expected: '1', p_data: 'two' })).status, 400);
  assert.equal(env.KKS_BUCKET.accesses, 0);
});

test('oversized Content-Length is rejected before storage access', async () => {
  const env = await environment(), jwt = await token();
  const response = await worker.fetch(request('{}', jwt, {
    headers: { Authorization: 'Bearer ' + jwt, 'Content-Length': String(MAX_REQUEST_BYTES + 1) }
  }), env);
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { message: 'payload too large' });
  assert.equal(env.KKS_BUCKET.accesses, 0);
});

test('chunked bodies cannot bypass the byte limit or a false Content-Length', async () => {
  const env = await environment(), jwt = await token();
  let canceled = false, produced = 0;
  const chunk = new Uint8Array(64 * 1024).fill(97);
  const body = new ReadableStream({
    pull(controller) { produced += chunk.byteLength; controller.enqueue(chunk); },
    cancel() { canceled = true; }
  });
  const req = request('', jwt, {
    body, duplex: 'half', headers: { Authorization: 'Bearer ' + jwt, 'Content-Length': '1' }
  });
  assert.equal((await worker.fetch(req, env)).status, 413);
  assert.equal(canceled, true);
  assert.ok(produced <= MAX_REQUEST_BYTES + 2 * chunk.byteLength);
  assert.equal(env.KKS_BUCKET.accesses, 0);
});

test('streamed UTF-8 is decoded across chunk boundaries; malformed UTF-8 is rejected', async () => {
  const env = await environment(), jwt = await token();
  const bytes = new TextEncoder().encode(JSON.stringify({ fn: 'kks_put_file', args: { p_name: 'קובץ', p_data: 'שלום' } }));
  let i = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (i === bytes.length) controller.close();
      else controller.enqueue(bytes.slice(i, ++i));
    }
  });
  assert.equal((await worker.fetch(request('', jwt, { body, duplex: 'half' }), env)).status, 200);
  assert.equal(await (await call(env, 'kks_get_file', { p_name: 'קובץ' })).json(), 'שלום');
  const invalid = request('', jwt, { body: new Uint8Array([0xc3, 0x28]) });
  assert.equal((await worker.fetch(invalid, env)).status, 400);
});

test('empty production destination returns 503 and cannot bootstrap accidentally', async t => {
  t.mock.method(console, 'error', () => {});
  const env = await environment({ KKS_BUCKET: new Bucket() });
  for (const [fn, args] of [
    ['kks_version', {}], ['kks_load', {}], ['kks_fetch', { p_have: -1 }],
    ['kks_save', { p_expected: 0, p_data: 'new db' }]
  ]) {
    const response = await call(env, fn, args);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Retry-After'), '1');
    assert.deepEqual(await response.json(), { message: 'storage not initialized' });
  }
  assert.equal(env.KKS_BUCKET.objects.size, 0);
  assert.equal((await call({ ...env, KKS_ALLOW_EMPTY: 'true' }, 'kks_save', { p_expected: 0, p_data: 'explicit new db' })).status, 200);
});

test('internal failures are sanitized and are not misclassified as client mistakes', async t => {
  const logs = [];
  t.mock.method(console, 'error', value => logs.push(value));
  const env = await environment();
  env.KKS_BUCKET.head = async () => { throw new TypeError('private database data must not leak'); };
  const response = await call(env, 'kks_version');
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { message: 'storage error' });
  assert.equal(logs.length, 1);
  assert.deepEqual(JSON.parse(logs[0]), { event: 'kks_storage_error', operation: 'kks_version', unavailable: false });
});

test('exhausted R2 throttling returns a retryable 503', async t => {
  t.mock.method(console, 'error', () => {});
  const env = await environment();
  let writes = 0;
  env.KKS_BUCKET.put = async () => { writes++; throw new Error('R2 put failed (10058)'); };
  const response = await call(env, 'kks_save', { p_expected: 1, p_data: 'two' });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Retry-After'), '1');
  assert.equal(writes, 6);
});
