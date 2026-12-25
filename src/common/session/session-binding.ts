import { createHash } from 'crypto';
import { parse, serialize } from 'cookie';
import type { NextFunction, Request, Response } from 'express';
import { compactDecrypt, jwtVerify } from 'jose';
import { decrypt } from '../encryption_decryption/crypto-utils';

/**
 * Session binding — makes the identity cookies trustworthy.
 *
 * Controllers read the tenant and the user straight from cookies
 * (`x-organization-schema`, `organization_id`, `system_user_id`, …). Before this
 * helper nothing tied those cookies to the signed access token, so a browser
 * holding cookies from two sign-ins (two tabs, two apps on one host, or plain
 * tampering) could send the token of user A together with the schema cookie of
 * tenant B and the request ran in tenant B.
 *
 * Every access token now carries `userId`, `organizationSchema`, `orgId`,
 * `sid` (session id) and `app` inside its encrypted payload. `app` is mandatory:
 * a token of Norbik Asset or Billing is never accepted here. A request is only
 * allowed to keep its identity cookies when they agree with the token:
 *
 *   system_user_id        ⇔ token.userId
 *   x-organization-schema ⇔ token.organizationSchema
 *   organization_id       ⇔ token.orgId   (tokens issued after this change)
 *   session_id            ⇔ token.sid     (tokens issued after this change)
 *
 * On disagreement the identity cookies are stripped from the request before
 * any controller sees them, so even routes WITHOUT JwtAuthGuard can no longer
 * be pointed at another tenant with a forged cookie.
 */

export const APP_ID = (process.env.AUTH_APP_ID || 'hrms').trim();

/** Cookies that describe "who / which tenant" — removed when binding fails. */
export const IDENTITY_COOKIES = [
  'system_user_id',
  'main_user_id',
  'organization_id',
  'x-organization-schema',
  'role_id',
  'permissions',
  'permissionToken',
  'branch_access',
  'profile_image',
] as const;

export const SESSION_COOKIES = ['jwtToken', 'jwt_refresh_token', 'session_id'] as const;

export interface SessionClaims {
  userId: number;
  organizationSchema: string;
  orgId?: number;
  sid?: string;
  app?: string;
  iat?: number;
  exp?: number;
  expired?: boolean;
}

const secretBytes = (envName: string): Uint8Array =>
  new TextEncoder().encode((process.env[envName] || '').padEnd(32, '0'));

/** Decrypts the JWE carried in the `data` claim of our access/refresh tokens. */
async function decryptPayload(data: string, secret: Uint8Array): Promise<any> {
  const { plaintext } = await compactDecrypt(data, secret);
  return JSON.parse(new TextDecoder().decode(plaintext));
}

/**
 * Verifies an access token's signature and returns its identity claims.
 * With `allowExpired` an expired-but-authentic token is accepted (the guard
 * decides whether a refresh is possible); a forged one never is.
 */
export async function readAccessClaims(
  token: string,
  opts: { allowExpired?: boolean; secretEnv?: string } = {},
): Promise<SessionClaims | null> {
  if (!token) return null;
  const secret = secretBytes(opts.secretEnv || 'JWT_ACCESS_SECRET_KEY');
  let payload: any;
  let expired = false;
  try {
    ({ payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] }));
  } catch (err: any) {
    if (opts.allowExpired && err?.code === 'ERR_JWT_EXPIRED' && err?.payload) {
      payload = err.payload;
      expired = true;
    } else {
      return null;
    }
  }
  if (!payload?.data || typeof payload.data !== 'string') return null;
  try {
    const inner = await decryptPayload(payload.data, secret);
    const userId = Number(inner?.userId);
    if (!Number.isFinite(userId) || !inner?.organizationSchema) return null;
    return {
      userId,
      organizationSchema: String(inner.organizationSchema),
      orgId: inner.orgId !== undefined && inner.orgId !== null ? Number(inner.orgId) : undefined,
      sid: inner.sid ? String(inner.sid) : undefined,
      app: inner.app ? String(inner.app) : undefined,
      iat: payload.iat,
      exp: payload.exp,
      expired,
    };
  } catch {
    return null;
  }
}

const safeDecrypt = (value?: string): string | null => {
  if (!value) return null;
  try {
    return decrypt(String(value));
  } catch {
    return null;
  }
};

export type BindingResult =
  | { ok: true; claims: SessionClaims }
  | { ok: false; reason: string };

/** Compares the identity cookies with the token claims. Pure apart from decrypt(). */
export function checkCookieBinding(
  cookies: Record<string, string | undefined>,
  claims: SessionClaims | null,
  expectedApp = APP_ID,
): BindingResult {
  if (!claims) return { ok: false, reason: 'Invalid access token' };
  if (claims.app !== expectedApp) {
    return { ok: false, reason: 'Token was issued for another application' };
  }

  const userId = safeDecrypt(cookies.system_user_id);
  if (userId === null || Number(userId) !== claims.userId) {
    return { ok: false, reason: 'User cookie does not match the session' };
  }

  const schema = safeDecrypt(cookies['x-organization-schema']);
  if (schema === null || schema !== claims.organizationSchema) {
    return { ok: false, reason: 'Organization cookie does not match the session' };
  }

  if (claims.orgId !== undefined) {
    const orgId = safeDecrypt(cookies.organization_id);
    if (orgId === null || Number(orgId) !== claims.orgId) {
      return { ok: false, reason: 'Organization id cookie does not match the session' };
    }
  }

  if (claims.sid !== undefined && cookies.session_id !== claims.sid) {
    return { ok: false, reason: 'Session cookie does not match the token' };
  }

  return { ok: true, claims };
}

/** Short, non-reversible id the browser may hold to detect identity switches. */
export function sessionFingerprint(sessionId?: string | null): string | null {
  if (!sessionId) return null;
  return createHash('sha256').update(`fp:${sessionId}`).digest('hex').slice(0, 24);
}

/** SHA-256 of a refresh token, stored per session (sessions.refresh_token). */
export function hashRefreshToken(token: string): string {
  return 'sha256:' + createHash('sha256').update(token).digest('hex');
}

// ---------------------------------------------------------------------------
// Request cookie helpers (work before AND after cookie-parser)
// ---------------------------------------------------------------------------

function rebuildCookieHeader(req: Request, cookies: Record<string, string | undefined>) {
  const parts: string[] = [];
  for (const [name, value] of Object.entries(cookies)) {
    if (value === undefined || value === null) continue;
    try {
      parts.push(serialize(name, String(value)));
    } catch {
      /* skip names that cannot be serialised */
    }
  }
  req.headers.cookie = parts.join('; ');
}

/** Removes cookies from the incoming request (never touches the browser). */
export function stripRequestCookies(req: Request, names: readonly string[]): void {
  const current = parse(req.headers.cookie || '');
  let changed = false;
  for (const n of names) {
    if (n in current) {
      delete current[n];
      changed = true;
    }
    if ((req as any).cookies && n in (req as any).cookies) {
      delete (req as any).cookies[n];
    }
  }
  if (changed) rebuildCookieHeader(req, current);
}

/**
 * Overwrites cookies on the incoming request with server-trusted values so
 * downstream `req.cookies.x` / `parse(req.headers.cookie)` reads get them.
 */
export function overrideRequestCookies(
  req: Request,
  values: Record<string, string | undefined | null>,
): void {
  const current = parse(req.headers.cookie || '');
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined || v === null) {
      delete current[k];
      if ((req as any).cookies) delete (req as any).cookies[k];
    } else {
      current[k] = v;
      if ((req as any).cookies) (req as any).cookies[k] = v;
    }
  }
  rebuildCookieHeader(req, current);
}

/**
 * Express middleware. Register after cookieNamespaceMiddleware and before
 * cookie-parser. Never rejects on its own — it removes untrusted identity
 * cookies and leaves the decision to JwtAuthGuard (which answers 401).
 */
export function sessionBindingMiddleware() {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const cookies = parse(req.headers.cookie || '');
      const hasIdentity = IDENTITY_COOKIES.some((n) => cookies[n] !== undefined);
      if (!hasIdentity && !cookies.jwtToken) return next();

      if (!cookies.jwtToken) {
        // No token → identity cookies cannot be trusted by anyone.
        stripRequestCookies(req, IDENTITY_COOKIES);
        (req as any).sessionBindingFailure = 'Access token missing';
        return next();
      }

      const claims = await readAccessClaims(cookies.jwtToken, { allowExpired: true });
      const result = checkCookieBinding(cookies, claims);
      if (result.ok === false) {
        stripRequestCookies(req, [...IDENTITY_COOKIES, ...SESSION_COOKIES]);
        (req as any).sessionBindingFailure = result.reason;
        console.warn(`[SessionBinding] ${req.method} ${req.originalUrl || req.url}: ${result.reason}`);
        return next();
      }

      (req as any).sessionClaims = result.claims;
      return next();
    } catch (err) {
      console.error('[SessionBinding] unexpected error:', (err as Error)?.message);
      stripRequestCookies(req, [...IDENTITY_COOKIES, ...SESSION_COOKIES]);
      (req as any).sessionBindingFailure = 'Session could not be verified';
      return next();
    }
  };
}
