// The HQ (מטה): people from above the course who read everything in it and change nothing. Whatever
// the screens show them, every change is refused here - only their own account, notifications and
// which course they look at stay theirs.

import type { NextFunction, Request, Response } from 'express';
import { forbidden } from './core';

export const HQ_READ_ONLY = 'הרשאת מטה - צפייה בלבד. אין אפשרות לערוך, לכתוב או להוסיף.';

/** what an HQ user may still send: their own sign-in, password, 2FA, contact, notifications and push, and which course they read */
const OWN = [
  /^\/auth\//,
  /^\/me\//,
  /^\/notifications(\/|$)/,
  /^\/push\//,
  /^\/client-error$/,
  /^\/courses\/(view|switch)$/,
];

export function hqMaySend(method: string, path: string): boolean {
  return ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) || OWN.some((r) => r.test(path));
}

export function hqReadOnly(req: Request, _res: Response, next: NextFunction): void {
  if (req.user?.role === 'hq' && !hqMaySend(req.method, req.path)) return next(forbidden(HQ_READ_ONLY));
  next();
}
