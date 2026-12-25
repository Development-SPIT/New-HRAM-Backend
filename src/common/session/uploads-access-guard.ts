import * as path from 'path';
import type { NextFunction, Request, Response } from 'express';

/**
 * Access control for the files served at `/uploads`: a signed-in user may only
 * read files of their own organization.
 *
 * This guard must run as middleware mounted AFTER `cookieNamespaceMiddleware`
 * and `sessionBindingMiddleware` in main.ts, because it relies on
 * `sessionBindingMiddleware` having already verified the request's cookies
 * against the signed access token and attached the result to the request as
 * `sessionClaims` (success) or `sessionBindingFailure` (mismatch/tamper).
 *
 * Extracted into its own file (rather than left inline in main.ts) so the
 * decision logic — the part that actually matters for tenant isolation — can
 * be unit-tested without needing a running Nest app or real HTTP request.
 */

export interface UploadsSessionClaims {
  orgId?: number;
  expired?: boolean;
}

export type UploadsAccessDecision =
  | { allowed: true }
  | { allowed: false; status: 401 | 403; message: string };

/**
 * Cleans a request path the same way the static file server will before it
 * looks for the file, so the access decision is made on the file that will
 * really be served.
 *
 * Why this matters: the guard used to read the raw URL text, but
 * `express.static` decodes and tidies it afterwards. A request such as
 * `/policy_documents/../org-265-1.png` did not look like an `org-265-` file to
 * the guard, yet the server resolved it to exactly that file — so any
 * logged-in user could read another organization's logo. `%2e%2e`, `..%2f`,
 * a doubled slash (`//org-265-1.png`) and upper-case names did the same.
 *
 * Returns the cleaned path (always starting with `/`), or `null` when the path
 * is unsafe and must be refused: bad percent-encoding, a NUL byte, a
 * backslash, or any `..` segment. Legitimate upload names never need those.
 */
export function normalizeUploadsPath(rawPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  if (decoded.split('/').some((segment) => segment === '..')) return null;
  const cleaned = path.posix.normalize(decoded);
  return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

/**
 * Pure decision function — no express types, no I/O. Takes the already
 * middleware-populated session state plus the requested path and returns
 * whether access should be allowed.
 *
 * - No session / binding failure / expired token → 401 (must be logged in).
 * - Path is unsafe (`..` segment, backslash, NUL, bad encoding) → 403.
 * - Path starts with a numeric tenant folder (`/212/...`): allowed only when it
 *   is exactly the caller's own verified organization id; wrong id → 403;
 *   session without an org id → 403 (fail closed).
 * - Anything else has no provable owner → 403.
 */
export function checkUploadsAccess(
  requestPath: string,
  sessionBindingFailure: unknown,
  claims: UploadsSessionClaims | undefined,
): UploadsAccessDecision {
  if (sessionBindingFailure || !claims || claims.expired) {
    return {
      allowed: false,
      status: 401,
      message: 'Authentication required to access this file.',
    };
  }

  const cleanPath = normalizeUploadsPath(requestPath);
  if (cleanPath === null) {
    return { allowed: false, status: 403, message: 'Invalid file path.' };
  }

  const wrongOrg: UploadsAccessDecision = {
    allowed: false,
    status: 403,
    message: 'This file belongs to a different organization.',
  };
  const unverifiedOrg: UploadsAccessDecision = {
    allowed: false,
    status: 403,
    message: 'Your organization could not be verified for this file.',
  };

  // Tenant folder: `/212/images/x.png` — the first folder is the organization id.
  // Exact text match (no leading zeros, no `Number()` tricks). If the session
  // does not carry an org id we cannot prove ownership, so we refuse.
  const folder = /^\/(\d+)(?:\/|$)/.exec(cleanPath);
  if (folder) {
    if (claims.orgId === undefined) return unverifiedOrg;
    return folder[1] === String(claims.orgId) ? { allowed: true } : wrongOrg;
  }

  // Every HRMS upload is stored under `uploads/<orgId>/`, so any other path has
  // no known owner and is refused (Asset allows it to any signed-in user).
  return unverifiedOrg;
}

/** Express middleware wrapper around {@link checkUploadsAccess}. */
export function uploadsAccessMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const claims = (req as any).sessionClaims as UploadsSessionClaims | undefined;
    const decision = checkUploadsAccess(
      req.path,
      (req as any).sessionBindingFailure,
      claims,
    );
    if (decision.allowed === false) {
      return res.status(decision.status).json({ message: decision.message });
    }
    return next();
  };
}
