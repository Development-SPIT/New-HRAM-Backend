import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { AUTH_COOKIE_NAMES } from '../config/cookie.config';

/**
 * Cookie namespacing — keeps this application's session cookies apart from
 * every other application served from the same host.
 *
 * WHY: browsers scope cookies by host and path, NOT by port. HRMS, Norbik Asset
 * and Billing can all run on the same host and use the same cookie names
 * (`jwtToken`, `session_id`, `x-organization-schema`, …). Without a prefix of
 * its own, signing in to one product would overwrite the other's session.
 *
 * HOW: on the wire every auth cookie carries an application prefix
 * (`AUTH_COOKIE_PREFIX`, default `nh_` for Norbik HRMS → `nh_jwtToken`).
 * Inside the application nothing changes: this middleware
 *   1. rewrites the incoming `Cookie` header so `nh_jwtToken` is seen as
 *      `jwtToken`, and DROPS any un-prefixed auth cookie (it belongs to another
 *      app or to a pre-namespacing build and must never authenticate here);
 *   2. wraps `res.cookie` / `res.clearCookie` so the 100+ existing call sites
 *      that read and write canonical names keep working unchanged.
 *
 * It must run BEFORE cookie-parser (see main.ts).
 */

const DEFAULT_PREFIX = 'nh_';
const PREFIX_RE = /^[A-Za-z0-9_-]{0,16}$/;

export const getAuthCookiePrefix = (): string => {
  const raw = process.env.AUTH_COOKIE_PREFIX;
  if (raw === undefined) return DEFAULT_PREFIX;
  const trimmed = raw.trim();
  // An explicit empty value turns namespacing off (single-app deployments).
  if (!PREFIX_RE.test(trimmed)) return DEFAULT_PREFIX;
  return trimmed;
};

/** Extra non-auth cookies this app owns and must also namespace. */
const EXTRA_NAMESPACED = ['connect.sid'];

const MANAGED = new Set<string>([...AUTH_COOKIE_NAMES, ...EXTRA_NAMESPACED]);

export const isManagedCookie = (name: string): boolean => MANAGED.has(name);

/** canonical name → name on the wire */
export const toWireName = (name: string, prefix = getAuthCookiePrefix()): string =>
  prefix && MANAGED.has(name) ? `${prefix}${name}` : name;

/**
 * Rewrites a raw Cookie header: prefixed managed cookies are renamed to their
 * canonical names, un-prefixed managed cookies are removed, anything else is
 * passed through untouched. Pure — exported for unit tests.
 */
export function rewriteCookieHeader(
  rawHeader: string | undefined,
  prefix = getAuthCookiePrefix(),
): { header: string; droppedForeign: string[] } {
  if (!rawHeader || !prefix) return { header: rawHeader ?? '', droppedForeign: [] };

  const out: string[] = [];
  const droppedForeign: string[] = [];

  for (const part of rawHeader.split(';')) {
    const pair = part.trim();
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const name = (eq === -1 ? pair : pair.slice(0, eq)).trim();
    const value = eq === -1 ? '' : pair.slice(eq + 1);

    if (name.startsWith(prefix) && MANAGED.has(name.slice(prefix.length))) {
      out.push(`${name.slice(prefix.length)}=${value}`);
    } else if (MANAGED.has(name)) {
      droppedForeign.push(name);
    } else {
      out.push(pair);
    }
  }

  return { header: out.join('; '), droppedForeign };
}

const PATCHED = Symbol('cookieNamespacePatched');

/** Express middleware — register with `app.use()` before cookie-parser. */
export function cookieNamespaceMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const prefix = getAuthCookiePrefix();
    if (!prefix) return next();

    const { header, droppedForeign } = rewriteCookieHeader(req.headers.cookie, prefix);
    if (req.headers.cookie !== undefined) req.headers.cookie = header;
    (req as any).foreignAuthCookies = droppedForeign;

    if (!(res as any)[PATCHED]) {
      (res as any)[PATCHED] = true;
      const originalCookie = res.cookie.bind(res);
      const originalClear = res.clearCookie.bind(res);

      (res as any).cookie = (name: string, value: any, options?: CookieOptions) =>
        options === undefined
          ? originalCookie(toWireName(name, prefix), value)
          : originalCookie(toWireName(name, prefix), value, options);

      (res as any).clearCookie = (name: string, options?: CookieOptions) =>
        originalClear(toWireName(name, prefix), options);

      // Escape hatch used only to delete pre-namespacing (legacy) cookies.
      (res as any).clearRawCookie = (name: string, options?: CookieOptions) =>
        originalClear(name, options);
    }

    next();
  };
}
