import type { CookieOptions } from 'express';

/**
 * Single source of truth for every auth cookie this service issues or clears.
 *
 * Everything is driven from `.env` so that moving between local / staging /
 * production is a config change, never a code change:
 *
 *   COOKIE_SECURE    true | false        (default: true when NODE_ENV=production)
 *   COOKIE_SAMESITE  lax | strict | none (default: lax)
 *   COOKIE_DOMAIN    .example.com        (optional — omit for host-only cookies)
 *   COOKIE_PATH      /                   (default: /)
 *
 *   AUTH_COOKIE_REMEMBER_MAX_AGE_MS  default 7 days
 *
 * Rules enforced here (browser requirements, not preferences):
 *   - SameSite=None is only honoured together with Secure, so `none` implies secure.
 *   - A cookie can only be deleted by a Set-Cookie whose name/path/domain match
 *     the one that created it, which is why clearing goes through the same config.
 */

export type SameSiteOption = 'lax' | 'strict' | 'none';

/** Every cookie the auth flow is allowed to create. All of them are HttpOnly. */
export const AUTH_COOKIE_NAMES = [
  'jwtToken',
  'jwt_refresh_token',
  'session_id',
  'system_user_id',
  'main_user_id',
  'organization_id',
  'x-organization-schema',
  'role_id',
  'permissions',
  'permissionToken',
  'branch_access',
  'profile_image',
  // Signed "password OK, waiting for the 2-step OTP" marker (10 min).
  'otp_pending',
] as const;

export type AuthCookieName = (typeof AUTH_COOKIE_NAMES)[number];

export const DEFAULT_REMEMBER_ME_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const isProduction = (): boolean => process.env.NODE_ENV === 'production';

const parseBool = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined || value === null || value.trim() === '')
    return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
};

export const getCookieSameSite = (): SameSiteOption => {
  const raw = (process.env.COOKIE_SAMESITE ?? '').trim().toLowerCase();
  if (raw === 'lax' || raw === 'strict' || raw === 'none') return raw;
  return 'lax';
};

export const getCookieSecure = (): boolean => {
  // SameSite=None is rejected by browsers unless the cookie is also Secure.
  if (getCookieSameSite() === 'none') return true;
  return parseBool(process.env.COOKIE_SECURE, isProduction());
};

export const getCookieDomain = (): string | undefined => {
  const raw = (process.env.COOKIE_DOMAIN ?? '').trim();
  // "localhost" as an explicit domain breaks cookies on some browsers — treat
  // it as "host-only", which is what you want in local development anyway.
  if (!raw || raw === 'localhost') return undefined;
  return raw;
};

export const getCookiePath = (): string => {
  const raw = (process.env.COOKIE_PATH ?? '').trim();
  return raw || '/';
};

export const getRememberMeMaxAgeMs = (): number => {
  const raw = Number(process.env.AUTH_COOKIE_REMEMBER_MAX_AGE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_REMEMBER_ME_MAX_AGE_MS;
};

/**
 * Options for every auth cookie we set.
 *
 * `httpOnly: true` is hard-coded on purpose: no auth value this service issues
 * is ever meant to be readable by client-side JavaScript. The frontend gets the
 * same data from `GET /auth/me` instead.
 */
export const authCookieOptions = (
  overrides: Partial<CookieOptions> = {},
): CookieOptions => {
  const domain = getCookieDomain();

  const base: CookieOptions = {
    secure: getCookieSecure(),
    sameSite: getCookieSameSite(),
    path: getCookiePath(),
    ...(domain ? { domain } : {}),
  };

  // `httpOnly` is applied last so no caller can punch a hole in it.
  return { ...base, ...overrides, httpOnly: true };
};

/**
 * Options used when deleting a cookie. `maxAge`/`expires` must be absent here —
 * Express sets its own expiry — but name, path, domain, secure and sameSite
 * still have to line up with how the cookie was created.
 */
export const clearCookieOptions = (
  overrides: Partial<CookieOptions> = {},
): CookieOptions => {
  const { maxAge: _maxAge, expires: _expires, ...rest } = authCookieOptions();
  return { ...rest, ...overrides };
};

/**
 * Cookies written before this refactor could carry any combination of
 * httpOnly / secure / sameSite / domain. A browser will only drop a cookie when
 * the clearing header matches the creating one, so on logout we emit the full
 * matrix once. This is what makes "logout actually logs you out" true for
 * sessions that started on an older build.
 */
export const legacyClearCookieOptionVariants = (): CookieOptions[] => {
  const path = getCookiePath();
  const configuredDomain = getCookieDomain();
  const domains: (string | undefined)[] = configuredDomain
    ? [configuredDomain, undefined]
    : [undefined];

  const sameSites: SameSiteOption[] = ['lax', 'strict', 'none'];
  const variants: CookieOptions[] = [];

  for (const domain of domains) {
    for (const sameSite of sameSites) {
      for (const secure of [true, false]) {
        // Browsers ignore SameSite=None without Secure, so that pair never
        // produced a stored cookie and does not need a clearing header.
        if (sameSite === 'none' && !secure) continue;

        for (const httpOnly of [true, false]) {
          variants.push({
            httpOnly,
            secure,
            sameSite,
            path,
            ...(domain ? { domain } : {}),
          });
        }
      }
    }
  }

  return variants;
};
