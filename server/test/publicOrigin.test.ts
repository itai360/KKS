import type { Request } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicOrigin } from '../src/publicOrigin';
import { setDriveFetch } from '../src/googleDrive';
import { setup } from './helpers';

const APP = 'https://kks.ccon-app.workers.dev';
const API = 'https://kks-roan.vercel.app';
const request = (header?: string | string[]) => ({
  protocol: 'https',
  host: 'kks-roan.vercel.app',
  headers: { 'x-kks-app-origin': header },
}) as unknown as Request;

afterEach(() => {
  vi.unstubAllEnvs();
  setDriveFetch(null);
});

describe('the public app origin', () => {
  it('accepts an exact configured app origin and preserves the directly reached server', () => {
    vi.stubEnv('KKS_APP_ORIGINS', `https://another.example, ${APP}`);
    expect(publicOrigin(request(APP))).toBe(APP);
    expect(publicOrigin(request())).toBe(API);
    vi.stubEnv('KKS_APP_ORIGINS', '');
    expect(publicOrigin(request(APP))).toBe(API);
  });

  it('rejects arbitrary origins, lookalike domains, userinfo, paths and malformed values', () => {
    const invalid = [
      'https://attacker.example',
      `${APP}.attacker.example`,
      'https://attacker.example@kks.ccon-app.workers.dev',
      'https://kks.ccon-app.workers.dev@attacker.example',
      `${APP}/`,
      `${APP}/callback`,
      `${APP}?query=x`,
      `${APP}#fragment`,
      'http://kks.ccon-app.workers.dev',
      'not a URL',
    ];
    vi.stubEnv('KKS_APP_ORIGINS', APP);
    for (const value of invalid) expect(publicOrigin(request(value)), value).toBe(API);
    expect(publicOrigin(request([APP, 'https://attacker.example']))).toBe(API);
    // A malformed configuration entry cannot authorize a non-origin value either.
    for (const value of invalid.slice(2)) {
      vi.stubEnv('KKS_APP_ORIGINS', value);
      expect(publicOrigin(request(value)), value).toBe(API);
    }
  });

  it.each([APP, API])('uses %s consistently when starting and completing Google Drive OAuth', async (origin) => {
    const c = await setup();
    vi.stubEnv('KKS_APP_ORIGINS', APP);
    vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-secret');
    const teams = await c.cmd.post('/api/teams', { name: 'צוות בדיקה', commanderId: c.ids.s1 });
    const teamId = teams.body[0].id as number;
    let tokenRedirect: string | null = null;
    setDriveFetch(async (url, init) => {
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        tokenRedirect = new URLSearchParams(String(init?.body)).get('redirect_uri');
        return Response.json({ access_token: 'test-access-token' });
      }
      if (url.includes('/drive/v3/files?q=')) return Response.json({ files: [{ id: 'test-folder' }] });
      if (url.includes('/upload/drive/v3/files')) return Response.json({ id: 'test-file', webViewLink: 'https://drive.google.com/file/d/test-file/view' });
      return new Response('', { status: 200 });
    });
    const headers: Record<string, string> = { host: 'kks-roan.vercel.app', 'x-forwarded-proto': 'https' };
    if (origin === APP) headers['x-kks-app-origin'] = APP;
    const started = await c.s1.post(`/api/takpatz/teams/${teamId}/drive`).set(headers);
    expect(started.status).toBe(200);
    const url = new URL(started.body.url);
    expect(url.searchParams.get('redirect_uri')).toBe(`${origin}/api/google/drive/callback`);
    const state = url.searchParams.get('state')!;
    const completed = await c.s1.get(`/api/google/drive/callback?state=${state}&code=test-code`).set(headers);
    expect(completed.status).toBe(303);
    expect(completed.headers.location).toContain(`/takpatz/${teamId}?drive=ok`);
    expect(tokenRedirect).toBe(`${origin}/api/google/drive/callback`);

    // Calendar uses the same callback route and public-origin decision.
    const calendar = await c.s1.post('/api/google/calendar/connect', {}).set(headers);
    expect(calendar.status).toBe(200);
    expect(new URL(calendar.body.url).searchParams.get('redirect_uri')).toBe(`${origin}/api/google/drive/callback`);
  });
});
