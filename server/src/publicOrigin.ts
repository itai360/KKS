import type { Request } from 'express';

/** The app gateway may supply its browser origin for OAuth callbacks and calendar links. */
export function publicOrigin(req: Request): string {
  const forwarded = req.headers['x-kks-app-origin'];
  const allowed = (process.env.KKS_APP_ORIGINS ?? '').split(',').map((origin) => origin.trim());
  if (typeof forwarded === 'string' && allowed.includes(forwarded)) {
    try {
      const url = new URL(forwarded);
      // Require an exact HTTPS origin, without credentials, a path, query or fragment.
      if (url.protocol === 'https:' && url.origin === forwarded) return forwarded;
    } catch {
      // Malformed headers fall back to the directly reached server.
    }
  }
  return `${req.protocol}://${req.host}`;
}
