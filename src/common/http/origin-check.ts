import type { NextFunction, Request, Response } from 'express';
import { parse } from 'cookie';
import { AUTH_COOKIE_NAMES } from '../config/cookie.config';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const clean = (origin: string) => origin.trim().replace(/\/+$/, '');

/** Browser origins that may call this API: CORS_ORIGINS, or the local frontend. */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const list = (env.CORS_ORIGINS ?? '').split(',').map(clean).filter(Boolean);
  return list.length ? list : ['http://localhost:3006'];
}

/**
 * Stops another website from changing data with a visitor's cookies, also on
 * routes that have no ApiKeyGuard. Requests without an Origin header (Billing,
 * scripts) or without a session cookie are not affected. Register it after
 * cookieNamespaceMiddleware.
 */
export function originCheckMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (SAFE_METHODS.has(req.method) || !origin) return next();

    const cookies = parse(req.headers.cookie || '');
    const hasSession = AUTH_COOKIE_NAMES.some((name) => cookies[name] !== undefined);
    if (hasSession && !allowedOrigins().includes(clean(origin))) {
      return res.status(403).json({
        statusCode: 403,
        message: 'This request did not come from an allowed website.',
      });
    }
    return next();
  };
}
