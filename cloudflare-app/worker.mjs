// Cloudflare serves the client; the existing application server authenticates
// API requests and persists them through the private Cloudflare storage gateway.
// The build substitutes the hash of the exact boot script in the emitted HTML.
const BOOT_HASH = '__KKS_BOOT_HASH__';

const securityHeaders = {
  'Content-Security-Policy': [
    "default-src 'self'",
    `script-src 'self' 'sha256-${BOOT_HASH}' https://accounts.google.com/gsi/client`,
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https://accounts.google.com",
    'frame-src https://accounts.google.com',
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()',
};

function apiOrigin(value, publicUrl) {
  const origin = new URL(value);
  const local = origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if ((!local && origin.protocol !== 'https:') || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash || origin.origin === publicUrl.origin) {
    throw new Error('Invalid API_ORIGIN');
  }
  return origin;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try {
        const upstream = apiOrigin(env.API_ORIGIN, url);
        upstream.pathname = url.pathname;
        upstream.search = url.search;
        const headers = new Headers(request.headers);
        headers.delete('host');
        // Never forward a caller's claimed public host. The server allowlists this origin.
        headers.set('x-kks-app-origin', url.origin);
        // The authentication/CSRF headers and host-only cookies pass through unchanged.
        // Manual redirects keep cookies and authenticated uploads on this origin.
        const response = await fetch(new Request(upstream, {
          method: request.method,
          headers,
          body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
          redirect: 'manual',
          duplex: 'half',
        }), { cache: 'no-store' });
        const output = new Response(response.body, response);
        output.headers.set('Cache-Control', 'no-store');
        const location = output.headers.get('Location');
        if (location) {
          const target = new URL(location, upstream);
          if (target.origin === upstream.origin) {
            output.headers.set('Location', `${url.origin}${target.pathname}${target.search}${target.hash}`);
          }
        }
        return output;
      } catch {
        return Response.json({ error: 'החיבור לשרת לא זמין כרגע. נסו שוב בעוד רגע.' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
      }
    }

    const response = await env.ASSETS.fetch(request);
    const output = new Response(response.body, response);
    for (const [name, value] of Object.entries(securityHeaders)) output.headers.set(name, value);
    const html = output.headers.get('Content-Type')?.includes('text/html');
    if (html || url.pathname === '/sw.js' || url.pathname === '/manifest.webmanifest') {
      output.headers.set('Cache-Control', 'no-cache');
    } else if (url.pathname.startsWith('/assets/') && response.ok) {
      output.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
    return output;
  },
};
