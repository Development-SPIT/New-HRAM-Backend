/**
 * Absolute session lifetime + refresh-token reuse classification.
 *
 * Pure helpers (no Nest / DB dependencies) used by JwtAuthGuard.
 *
 *   SESSION_ABSOLUTE_MAX           default 12h  (normal login)
 *   SESSION_ABSOLUTE_MAX_REMEMBER  default 7d   ("Remember me" login)
 *
 * Durations are "<int><s|m|h|d>", e.g. 90s, 30m, 12h, 7d. Anything else falls
 * back to the default.
 */

export const DEFAULT_SESSION_ABSOLUTE_MAX = '12h';
export const DEFAULT_SESSION_ABSOLUTE_MAX_REMEMBER = '7d';
export const REFRESH_GRACE_MS = 60_000;

const UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** Parses "<int><s|m|h|d>" to ms; returns null when the value is not valid. */
export function parseDurationMs(value: string | undefined | null): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d+)\s*([smhd])$/i.exec(value.trim());
  if (!match) return null;
  const ms = Number(match[1]) * UNIT_MS[match[2].toLowerCase()];
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** Maximum age of a session since login, regardless of activity. */
export function sessionMaxAgeMs(rememberMe: boolean): number {
  const raw = rememberMe
    ? process.env.SESSION_ABSOLUTE_MAX_REMEMBER
    : process.env.SESSION_ABSOLUTE_MAX;
  const fallback = rememberMe
    ? DEFAULT_SESSION_ABSOLUTE_MAX_REMEMBER
    : DEFAULT_SESSION_ABSOLUTE_MAX;
  return parseDurationMs(raw) ?? (parseDurationMs(fallback) as number);
}

/**
 * True when the session is older than its absolute cap. A missing or
 * unreadable login_at fails closed (treated as expired).
 */
export function isSessionPastAbsoluteMax(
  loginAt: Date | string | number | null | undefined,
  rememberMe: boolean | null | undefined,
  now: number = Date.now(),
): boolean {
  if (loginAt === null || loginAt === undefined || loginAt === '') return true;
  const loginMs = loginAt instanceof Date ? loginAt.getTime() : new Date(loginAt).getTime();
  if (!Number.isFinite(loginMs)) return true;
  return now - loginMs > sessionMaxAgeMs(!!rememberMe);
}

export type RefreshClassification = 'current' | 'grace' | 'reuse' | 'legacy';

export interface StoredRefreshHashes {
  current?: string;
  previous?: string;
  rotatedAt?: number;
}

/**
 * Where does the presented refresh-token hash stand against the hashes stored
 * for this session?
 *
 *   current – it is the live token
 *   grace   – it is the token rotated out less than graceMs ago (parallel request)
 *   reuse   – anything else: an old / unknown token for this session
 *   legacy  – the session has no per-session hash (pre-rotation rows)
 */
export function classifyRefresh(
  stored: StoredRefreshHashes,
  presentedHash: string,
  now: number = Date.now(),
  graceMs: number = REFRESH_GRACE_MS,
): RefreshClassification {
  if (!stored || !stored.current) return 'legacy';
  if (stored.current === presentedHash) return 'current';
  if (
    !!stored.previous &&
    stored.previous === presentedHash &&
    typeof stored.rotatedAt === 'number' &&
    Number.isFinite(stored.rotatedAt) &&
    now - stored.rotatedAt < graceMs
  ) {
    return 'grace';
  }
  return 'reuse';
}
