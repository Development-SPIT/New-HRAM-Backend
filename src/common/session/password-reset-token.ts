import { createHash, randomUUID } from 'crypto';
import { jwtVerify, SignJWT } from 'jose';

/**
 * Signed, expiring, single-use password links.
 *
 * Before: every e-mail link was `/set-forgot-password?userId=<id>` and
 * `POST /auth/reset-password` accepted `{ userId, newPassword }` from anyone.
 * Knowing (or guessing) an id was enough to take over an account, and the
 * endpoint then signed that account in on top of whatever session the browser
 * already had — the "admin opens the user's reset link and lands inside the
 * admin session" bug.
 *
 * After: links carry `?token=<jwt>`. The token is
 *   - signed with a dedicated secret (PASSWORD_LINK_SECRET, falling back to a
 *     derivation of JWT_ACCESS_SECRET_KEY so no new env var is required);
 *   - bound to one account (`sub`) and one purpose (`pur`);
 *   - single-use: `fp` is a fingerprint of the account's CURRENT password hash.
 *     Setting a password changes the hash, so every outstanding link for that
 *     account — including the one just used — stops verifying. No table, no
 *     Redis key, nothing to clean up.
 */

export type PasswordLinkPurpose = 'reset' | 'invite' | 'otp';

const DEFAULT_TTL: Record<PasswordLinkPurpose, string> = {
  reset: process.env.PASSWORD_RESET_LINK_TTL || '24h',
  invite: process.env.PASSWORD_INVITE_LINK_TTL || '48h',
  otp: process.env.PASSWORD_OTP_LINK_TTL || '15m',
};

const ISSUER = 'norbik-hrms/password-link';

const secret = (): Uint8Array => {
  const explicit = (process.env.PASSWORD_LINK_SECRET || '').trim();
  const base = explicit || `${process.env.JWT_ACCESS_SECRET_KEY || ''}::password-link::v1`;
  if (!base || base === '::password-link::v1') {
    throw new Error('PASSWORD_LINK_SECRET (or JWT_ACCESS_SECRET_KEY) must be set');
  }
  return createHash('sha256').update(base).digest();
};

/** Fingerprint of the stored password hash (or of "no password yet"). */
export function passwordFingerprint(userId: number, passwordHash?: string | null): string {
  return createHash('sha256')
    .update(`${userId}:${passwordHash || 'no-password'}`)
    .digest('hex')
    .slice(0, 32);
}

export interface PasswordLinkAccount {
  user_id: number;
  password?: string | null;
}

export async function issuePasswordLinkToken(
  account: PasswordLinkAccount,
  purpose: PasswordLinkPurpose,
  ttl: string = DEFAULT_TTL[purpose],
): Promise<string> {
  if (!account?.user_id) throw new Error('issuePasswordLinkToken: account.user_id is required');
  return new SignJWT({
    pur: purpose,
    fp: passwordFingerprint(account.user_id, account.password),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(account.user_id))
    .setIssuer(ISSUER)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(ttl)
    .sign(secret());
}

export type PasswordLinkCheck =
  | { valid: true; userId: number; purpose: PasswordLinkPurpose }
  | { valid: false; reason: 'expired' | 'invalid' | 'used' };

/** Signature + expiry only. Call `confirmPasswordLinkFingerprint` with the account next. */
export async function decodePasswordLinkToken(token: string): Promise<
  | { ok: true; userId: number; purpose: PasswordLinkPurpose; fp: string }
  | { ok: false; reason: 'expired' | 'invalid' }
> {
  if (!token || typeof token !== 'string' || token.length > 2048) {
    return { ok: false, reason: 'invalid' };
  }
  try {
    const { payload } = await jwtVerify(token, secret(), {
      algorithms: ['HS256'],
      issuer: ISSUER,
    });
    const userId = Number(payload.sub);
    const purpose = payload.pur as PasswordLinkPurpose;
    if (!Number.isFinite(userId) || !['reset', 'invite', 'otp'].includes(purpose)) {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, userId, purpose, fp: String(payload.fp || '') };
  } catch (err: any) {
    return { ok: false, reason: err?.code === 'ERR_JWT_EXPIRED' ? 'expired' : 'invalid' };
  }
}

export async function verifyPasswordLinkToken(
  token: string,
  loadAccount: (userId: number) => Promise<PasswordLinkAccount | null>,
): Promise<PasswordLinkCheck> {
  const decoded = await decodePasswordLinkToken(token);
  if (decoded.ok === false) return { valid: false, reason: decoded.reason };
  const account = await loadAccount(decoded.userId);
  if (!account) return { valid: false, reason: 'invalid' };
  if (passwordFingerprint(account.user_id, account.password) !== decoded.fp) {
    return { valid: false, reason: 'used' };
  }
  return { valid: true, userId: decoded.userId, purpose: decoded.purpose };
}

export function passwordLinkErrorMessage(reason: 'expired' | 'invalid' | 'used'): string {
  switch (reason) {
    case 'expired':
      return 'This link has expired. Please ask for a new one.';
    case 'used':
      return 'This link has already been used. Please ask for a new one.';
    default:
      return 'This link is invalid. Please ask for a new one.';
  }
}

/** Builds the e-mail link for the Set Password page. */
export async function buildPasswordLink(
  account: PasswordLinkAccount,
  purpose: PasswordLinkPurpose,
  baseUrl = process.env.CLIENT_ORIGIN_URL || '',
): Promise<string> {
  const token = await issuePasswordLinkToken(account, purpose);
  return `${baseUrl.replace(/\/+$/, '')}/set-forgot-password?token=${encodeURIComponent(token)}`;
}
