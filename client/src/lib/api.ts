export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// The serverless deployment numbers every saved change. The app sends back the
// newest number it has seen, so no server copy answers with older data - also
// after a reload of the tab (kept for the tab's life).
const VERSION_KEY = 'kks.v';
let seenVersion = (() => {
  try {
    return Number(sessionStorage.getItem(VERSION_KEY)) || 0;
  } catch {
    return 0;
  }
})();
export function noteVersion(v: unknown): void {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= seenVersion) return;
  seenVersion = n;
  try {
    sessionStorage.setItem(VERSION_KEY, String(n));
  } catch {
    /* this page only */
  }
}
/** the newest change number any answer has brought (0: none yet) */
export const seenDataVersion = () => seenVersion;
export function versionHeaders(): Record<string, string> {
  return seenVersion ? { 'x-kks-v': String(seenVersion) } : {};
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

// While the app is open, an ended session asks to sign in again over the
// current screen - so what was typed stays - and the request is then sent again.
let reauthHandler: (() => Promise<boolean>) | null = null;
let reauthPending: Promise<boolean> | null = null;
export function setReauthHandler(fn: (() => Promise<boolean>) | null): void {
  reauthHandler = fn;
}

/** The session ended: resolves true once the same person has signed in again. */
export function sessionLost(): Promise<boolean> {
  if (!reauthHandler) {
    onUnauthorized?.();
    return Promise.resolve(false);
  }
  reauthPending ??= reauthHandler().finally(() => {
    reauthPending = null;
  });
  return reauthPending;
}

// answering 401 here means the sign-in itself failed, not that a session ended
const SIGN_IN = /^\/api\/(auth\/(login|google|logout)|setup)\b/;

// requests still waiting for an answer, for the stuck-screen report (see reportIssue)
const inflight = new Map<number, { url: string; at: number }>();
let requestSeq = 0;
export function pendingRequests(): { url: string; ms: number }[] {
  return [...inflight.values()].map((r) => ({ url: r.url, ms: Date.now() - r.at }));
}

/** Sends what went wrong in this browser to the server log (rate-limited there). */
export function reportIssue(message: string, details: Record<string, unknown> = {}): void {
  void fetch('/api/client-error', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-kks': '1', 'content-type': 'application/json' },
    body: JSON.stringify({
      path: location.pathname.slice(0, 300),
      message: message.slice(0, 500),
      stack: JSON.stringify({ ...details, sw: !!navigator.serviceWorker?.controller, visible: document.visibilityState, online: navigator.onLine, ua: navigator.userAgent }).slice(0, 2000),
    }),
  }).catch(() => undefined);
}

const GET_TIMEOUT_MS = 12_000;

/** One attempt; a read that gets no complete answer in time is cut off instead of waiting forever. */
async function attempt(url: string, init: RequestInit, timeoutMs: number | null): Promise<{ res: Response; text: string }> {
  const ctrl = timeoutMs ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs!) : null;
  const id = ++requestSeq;
  inflight.set(id, { url, at: Date.now() });
  try {
    const res = await fetch(url, ctrl ? { ...init, signal: ctrl.signal } : init);
    return { res, text: await res.text() };
  } finally {
    if (timer) clearTimeout(timer);
    inflight.delete(id);
  }
}

async function request<T>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}, retried = false): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', cache: 'no-store', headers: { 'x-kks': '1', ...versionHeaders(), ...headers } };
  if (body instanceof Blob || body instanceof ArrayBuffer) {
    init.body = body;
  } else if (body !== undefined) {
    (init.headers as Record<string, string>)['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let out: { res: Response; text: string } | null = null;
  // a read is tried twice; a change is sent once, so it is never applied twice
  for (let i = 0; i < (method === 'GET' ? 2 : 1) && !out; i++) {
    try {
      out = await attempt(url, init, method === 'GET' ? GET_TIMEOUT_MS : null);
    } catch (e) {
      const timedOut = (e as Error)?.name === 'AbortError';
      if (timedOut) reportIssue('request timed out', { url, try: i + 1 });
      if (i + 1 >= (method === 'GET' ? 2 : 1)) {
        throw new ApiError(0, timedOut ? 'השרת לא ענה בזמן. נסו לרענן את הדף.' : 'אין חיבור לשרת. בדוק את החיבור ונסה שוב.');
      }
    }
  }
  const { res, text } = out!;
  noteVersion(res.headers.get('x-kks-v'));
  // a 401 comes before the server acts on anything, so sending the request again is safe
  if (res.status === 401 && !SIGN_IN.test(url) && !retried && (await sessionLost())) return request<T>(method, url, body, headers, true);
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'אירעה שגיאה');
  return data as T;
}

/**
 * A file the server makes (a spreadsheet): its bytes and the name the server gave it. A failed answer
 * carries the server's own words, as any request's does; an ended session asks to sign in again first.
 */
export async function fetchFile(url: string, retried = false): Promise<{ name: string; data: Blob }> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { 'x-kks': '1', ...versionHeaders() } });
  } catch {
    throw new ApiError(0, 'אין חיבור לשרת. בדוק את החיבור ונסה שוב.');
  }
  noteVersion(res.headers.get('x-kks-v'));
  if (res.status === 401 && !retried && (await sessionLost())) return fetchFile(url, true);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body?.error ?? 'אירעה שגיאה');
  }
  const disposition = res.headers.get('content-disposition') ?? '';
  const m = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  return { name: m ? decodeURIComponent(m[1]) : 'file', data: await res.blob() };
}

// A change the server took: every screen open on this device (and in the browser's other tabs) shows it at
// once - not only the screen that saved it, and not only after the next sync (lib/realtime.ts listens).
const savedListeners = new Set<() => void>();
export function onSaved(fn: () => void): () => void {
  savedListeners.add(fn);
  return () => savedListeners.delete(fn);
}
function saved<T>(answer: T): T {
  savedListeners.forEach((l) => l());
  return answer;
}

// A double click (or an impatient second tap) sends the same change twice; while the
// first is on its way, the second one waits for its answer instead of creating a copy.
const sending = new Map<string, Promise<unknown>>();
function change<T>(method: string, url: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  const what = body instanceof File ? `${body.name}|${body.size}|${body.lastModified}` : body instanceof Blob || body instanceof ArrayBuffer ? null : JSON.stringify(body ?? null);
  if (what === null) return request<T>(method, url, body, headers).then(saved);
  const key = `${method} ${url} ${what}`;
  const pending = sending.get(key);
  if (pending) return pending as Promise<T>;
  const p = request<T>(method, url, body, headers)
    .then(saved)
    .finally(() => sending.delete(key));
  sending.set(key, p);
  return p;
}

/**
 * Resolves once every change on its way has its answer: a screen that saves each field as it is left
 * (the teams dialog) closes, or says "saved", only after those answers came back.
 */
export async function changesSettled(): Promise<{ waited: boolean; failed: boolean; error?: string }> {
  let waited = false;
  let error: string | undefined;
  let failed = false;
  while (sending.size) {
    waited = true;
    const answers = await Promise.allSettled([...sending.values()]);
    for (const a of answers) {
      if (a.status !== 'rejected') continue;
      failed = true;
      // the server's own words (the rank is already given, the name is taken), said where it was refused
      error ??= a.reason instanceof Error ? a.reason.message : undefined;
    }
  }
  return { waited, failed, error };
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body: unknown = {}) => change<T>('POST', url, body),
  patch: <T>(url: string, body: unknown) => change<T>('PATCH', url, body),
  put: <T>(url: string, body: unknown) => change<T>('PUT', url, body),
  del: <T>(url: string) => change<T>('DELETE', url),
  upload: <T>(url: string, file: File) =>
    change<T>('POST', url, file, { 'content-type': file.type || 'application/octet-stream', 'x-filename': encodeURIComponent(file.name) }),
};

/**
 * Only the fields a form changed. Saving an edit then leaves alone what someone
 * else changed meanwhile (the commander marks a cadet dismissed while a team
 * commander fixes the phone number - the status stays dismissed).
 */
export function changedFields<T extends Record<string, unknown>>(before: Partial<T>, after: T): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(after) as (keyof T)[]) if (JSON.stringify(after[k] ?? null) !== JSON.stringify(before[k] ?? null)) out[k] = after[k];
  return out;
}

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}
