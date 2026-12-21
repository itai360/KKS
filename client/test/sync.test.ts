// A change saved on one screen shows on every other screen open on the device at once - on the serverless
// deployment too, where there is no stream and the app asks the server every few seconds what changed.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let version = 1;
let syncs = 0;
const noop = () => undefined;

beforeAll(() => {
  vi.stubGlobal('document', { hidden: false, visibilityState: 'visible', addEventListener: noop, removeEventListener: noop });
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'x-kks-v': String(version) } });
    if (url === '/api/public/info') return json({ realtime: 'poll' });
    if (url.startsWith('/api/sync')) {
      syncs++;
      return json({ v: version, n: 0, notifications: [] });
    }
    if (init.method && init.method !== 'GET') {
      if (url.includes('refused')) return json({ error: 'אין הרשאה' }, 403);
      version++;
      return json({ ok: true });
    }
    return json({});
  });
});
afterAll(() => vi.unstubAllGlobals());

describe('a change saved here', () => {
  it('refreshes every open screen at once, not at the next sync', async () => {
    const { api, onSaved } = await import('../src/lib/api');
    const { connectRealtime, disconnectRealtime, onChange } = await import('../src/lib/realtime');
    let saves = 0;
    onSaved(() => saves++);
    connectRealtime();
    // the first sync, on connecting
    await vi.waitFor(() => expect(syncs).toBe(1));
    const changed: string[][] = [];
    const off = onChange((t) => changed.push(t));

    await api.patch('/api/tasks/7', { deadline: '2026-12-20' });
    expect(saves).toBe(1);
    // asked again right after the save (the timer would ask only after 8 seconds), and the newer version
    // refreshes everything on the screen
    await vi.waitFor(() => expect(changed).toContainEqual(['*']), { timeout: 2000 });
    expect(syncs).toBe(2);

    // a change the server refused changed nothing: nothing is fetched again for it
    await expect(api.post('/api/refused', { x: 1 })).rejects.toThrow('אין הרשאה');
    expect(saves).toBe(1);

    off();
    disconnectRealtime();
  });
});
