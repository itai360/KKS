import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { MAX_REQUEST_BYTES } from './store.mjs';

// Run the actual Deno entrypoint offline using the installed JOSE package.
// The Deno server hook is intercepted; all upstream requests below are mocked.
const source = (await readFile(new URL('../supabase/functions/kks-store/index.ts', import.meta.url), 'utf8'))
  .replace("'npm:jose@5.9.6'", JSON.stringify(import.meta.resolve('jose')));
const previousDeno = globalThis.Deno;
globalThis.Deno = { serve() {} };
let createForwarder;
try {
  ({ createForwarder } = await import('data:text/javascript;base64,' +
    Buffer.from(stripTypeScriptTypes(source)).toString('base64')));
} finally {
  if (previousDeno === undefined) delete globalThis.Deno;
  else globalThis.Deno = previousDeno;
}

const pair = await generateKeyPair('RS256', { extractable: true });
const key = await exportJWK(pair.publicKey);
const verificationKey = createLocalJWKSet({ keys: [{ ...key, kid: 'test', alg: 'RS256', use: 'sig' }] });
async function token(overrides = {}, signingKey = pair.privateKey, algorithm = 'RS256') {
  return new SignJWT({
    iss: 'https://oidc.vercel.com/itais-projects-603c58d7',
    aud: 'https://vercel.com/itais-projects-603c58d7',
    owner_id: 'team_Jw27U4jTQuFt07RXg5GQd0y8',
    project_id: 'prj_DmKG343Z44xA1dJHbNqmVNjxIS1c',
    environment: 'production', exp: Math.floor(Date.now() / 1000) + 600,
    ...overrides,
  }).setProtectedHeader({ alg: algorithm, kid: 'test' }).sign(signingKey);
}
function request(jwt, body = '{}', options = {}) {
  return new Request('https://old-storage.example/functions/v1/kks-store', {
    method: 'POST', body,
    headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
    ...options,
  });
}

test('forwarder preserves bearer, raw bytes, content type, status and retry hint', async () => {
  const jwt = await token();
  const authorization = 'bEaReR  ' + jwt;
  const input = new TextEncoder().encode(' { "fn": "kks_put_file", "args": {"p_name":"קובץ", "p_data":"  "} }\n');
  const output = new TextEncoder().encode(' {"message": "storage temporarily unavailable"}\n');
  let calls = 0;
  const forwarder = createForwarder({ verificationKey, fetcher: async (url, options) => {
    calls++;
    assert.equal(url, 'https://kks-store.ccon-app.workers.dev');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.get('Authorization'), authorization);
    assert.equal(options.headers.get('Content-Type'), 'application/json; charset=utf-8');
    assert.equal(options.headers.get('Cookie'), null);
    assert.deepEqual(new Uint8Array(options.body), input);
    return new Response(output, { status: 503, headers: {
      'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '1', 'Set-Cookie': 'must-not-forward=x',
    } });
  } });
  const response = await forwarder(request(jwt, input, { headers: {
    Authorization: authorization, 'Content-Type': 'application/json; charset=utf-8', Cookie: 'private=x',
  } }));
  assert.equal(calls, 1);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(response.headers.get('Retry-After'), '1');
  assert.equal(response.headers.get('Set-Cookie'), null);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), output);
});

test('forwarder rejects every untrusted OIDC scope and missing/expired expiry before forwarding', async () => {
  let calls = 0;
  const forwarder = createForwarder({ verificationKey, fetcher: async () => { calls++; return new Response('null'); } });
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [
    { iss: 'https://attacker.example' }, { aud: 'https://attacker.example' },
    { owner_id: 'other-team' }, { project_id: 'other-project' }, { environment: 'preview' },
    { exp: undefined }, { exp: now - 1 }, { nbf: now + 60 },
    { owner_id: undefined }, { project_id: undefined }, { environment: undefined },
  ]) {
    assert.equal((await forwarder(request(await token(claims)))).status, 401, JSON.stringify(claims));
  }
  const attacker = await generateKeyPair('RS256');
  for (const jwt of ['invalid', await token({}, attacker.privateKey), await token({}, new Uint8Array(32).fill(7), 'HS256')]) {
    assert.equal((await forwarder(request(jwt))).status, 401);
  }
  assert.equal((await forwarder(request('', '{}', { headers: {} }))).status, 401);
  assert.equal((await forwarder(new Request('https://old-storage.example/'))).status, 405);
  assert.equal(calls, 0);
});

test('request size limit matches the Worker and cannot be bypassed with chunked data or false length', async () => {
  const jwt = await token();
  let calls = 0;
  const forwarder = createForwarder({ verificationKey, fetcher: async () => { calls++; return new Response('null'); } });
  const limit = String(MAX_REQUEST_BYTES + 1);
  for (const length of [limit, '-1', '1.5', '9007199254740993']) {
    const response = await forwarder(request(jwt, '{}', { headers: { Authorization: 'Bearer ' + jwt, 'Content-Length': length } }));
    assert.equal(response.status, length === limit ? 413 : 400);
  }
  let canceled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(65536)); },
    cancel() { canceled = true; },
  });
  const response = await forwarder(request(jwt, body, {
    duplex: 'half', headers: { Authorization: 'Bearer ' + jwt, 'Content-Length': '1' },
  }));
  assert.equal(response.status, 413);
  assert.equal(canceled, true);
  assert.equal(calls, 0);
  assert.equal((await forwarder(request(jwt, new Uint8Array(MAX_REQUEST_BYTES)))).status, 200);
  assert.equal(calls, 1);
});

test('oversized upstream bodies are rejected and canceled without leaking their contents', async () => {
  let canceled = false;
  const forwarder = createForwarder({ verificationKey, fetcher: async () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(65536)); },
    cancel() { canceled = true; },
  })) });
  const response = await forwarder(request(await token()));
  assert.equal(response.status, 502);
  assert.equal(canceled, true);
  assert.deepEqual(await response.json(), { message: 'storage unavailable' });
});

test('request read and upstream response reads have bounded deadlines', { timeout: 2000 }, async () => {
  const jwt = await token();
  let requested = false;
  const requestForwarder = createForwarder({ verificationKey, requestTimeoutMs: 20,
    fetcher: async () => { requested = true; return new Response('null'); } });
  const stalledRequest = new ReadableStream({});
  assert.equal((await requestForwarder(request(jwt, stalledRequest, { duplex: 'half' }))).status, 408);
  assert.equal(requested, false);

  let canceled = false;
  const responseForwarder = createForwarder({ verificationKey, upstreamTimeoutMs: 20,
    fetcher: async () => new Response(new ReadableStream({ cancel() { canceled = true; } })) });
  assert.equal((await responseForwarder(request(jwt))).status, 504);
  assert.equal(canceled, true);

  const connectionForwarder = createForwarder({ verificationKey, upstreamTimeoutMs: 20,
    fetcher: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }) });
  assert.equal((await connectionForwarder(request(jwt))).status, 504);
});

test('failed upstream writes are never replayed or logged by the forwarder', async t => {
  let calls = 0;
  const logs = [];
  t.mock.method(console, 'log', value => logs.push(value));
  t.mock.method(console, 'error', value => logs.push(value));
  const forwarder = createForwarder({ verificationKey, fetcher: async () => {
    calls++;
    throw new Error('a private token or database fragment must not escape');
  } });
  const response = await forwarder(request(await token(), '{"fn":"kks_save"}'));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { message: 'storage unavailable' });
  assert.equal(calls, 1);
  assert.deepEqual(logs, []);
});
