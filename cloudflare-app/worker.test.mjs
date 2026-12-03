import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import worker from './worker.mjs';

const origin = 'https://kks.example';
const backend = 'https://backend.example';
const env = { API_ORIGIN: backend, ASSETS: { fetch: () => new Response('client', { headers: { 'Content-Type': 'text/html' } }) } };

test('API requests preserve identity, body, version and response cookies; redirects stay on the app', async (t) => {
  t.mock.method(globalThis, 'fetch', async (req, options) => {
    assert.equal(req.url, backend + '/api/auth/login?mode=staff');
    assert.equal(req.headers.get('cookie'), 'kks_session=existing');
    assert.equal(req.headers.get('x-kks'), '1');
    assert.equal(req.headers.get('x-kks-v'), '41');
    assert.equal(req.headers.get('x-kks-app-origin'), origin);
    assert.equal(req.headers.get('host'), null);
    assert.equal(await req.text(), 'login body');
    assert.equal(req.redirect, 'manual');
    assert.equal(options.cache, 'no-store');
    return new Response(null, { status: 303, headers: {
      Location: backend + '/weeks/3?section=tasks',
      'Set-Cookie': 'kks_session=new; HttpOnly; Secure; SameSite=Lax; Path=/',
      'x-kks-v': '42',
    } });
  });
  const response = await worker.fetch(new Request(origin + '/api/auth/login?mode=staff', {
    method: 'POST', body: 'login body', headers: {
      cookie: 'kks_session=existing', 'x-kks': '1', 'x-kks-v': '41',
      'x-kks-app-origin': 'https://attacker.example', host: 'attacker.example',
    },
  }), env);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Location'), origin + '/weeks/3?section=tasks');
  assert.match(response.headers.get('set-cookie'), /kks_session=new; HttpOnly/);
  assert.equal(response.headers.get('x-kks-v'), '42');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('authenticated API errors are passed through, never replaced by the SPA', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'forbidden' }, { status: 403 }));
  const response = await worker.fetch(new Request(origin + '/api/weeks/1'), env);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'forbidden' });
});

test('external OAuth destinations remain intact', async (t) => {
  const google = 'https://accounts.google.com/o/oauth2/v2/auth?state=example';
  t.mock.method(globalThis, 'fetch', async () => Response.redirect(google));
  const response = await worker.fetch(new Request(origin + '/api/google/drive/callback'), env);
  assert.equal(response.headers.get('Location'), google);
});

test('a transport failure returns a retryable error with no cache or internal details', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw Error('private internal error'); });
  const response = await worker.fetch(new Request(origin + '/api/weeks'), env);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.doesNotMatch(await response.text(), /private/);
});

test('invalid upstreams and a loop back to this Worker are rejected before fetch', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', () => { throw Error('must not fetch'); });
  for (const value of [origin, 'https://backend.example/api', 'http://backend.example', 'https://user:pass@backend.example']) {
    assert.equal((await worker.fetch(new Request(origin + '/api/me'), { ...env, API_ORIGIN: value })).status, 502);
  }
  assert.equal(mock.mock.calls.length, 0);
});

test('SPA documents and update files revalidate; hashed assets are immutable', async () => {
  for (const path of ['/weeks/3', '/sw.js', '/manifest.webmanifest']) {
    const response = await worker.fetch(new Request(origin + path), env);
    assert.equal(response.headers.get('Cache-Control'), 'no-cache');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  }
  const jsEnv = { ...env, ASSETS: { fetch: () => new Response('export {}', { headers: { 'Content-Type': 'text/javascript' } }) } };
  const response = await worker.fetch(new Request(origin + '/assets/index-abc.js'), jsEnv);
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
});

test('built CSP permits the actual boot script of the published client', async () => {
  const built = (await import('../dist/cloudflare/worker.mjs')).default;
  const html = readFileSync(new URL('../dist/client/index.html', import.meta.url), 'utf8');
  const boot = html.match(/<script id="boot-policy">([\s\S]*?)<\/script>/)[1];
  const hash = createHash('sha256').update(boot).digest('base64');
  const response = await built.fetch(new Request(origin + '/weeks/3'), env);
  assert.ok(response.headers.get('Content-Security-Policy').includes(`'sha256-${hash}'`));
  assert.ok(!response.headers.get('Content-Security-Policy').includes("script-src 'self' 'unsafe-inline'"));
});
