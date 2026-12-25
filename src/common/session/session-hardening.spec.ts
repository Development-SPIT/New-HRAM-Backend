/**
 * Unit tests for the session-hardening helpers (no DB / Redis needed).
 *   npx jest src/common/session/session-hardening.spec.ts
 */
process.env.COOKIES_ENCRYPTION = process.env.COOKIES_ENCRYPTION || 'unit-test-cookie-key';
process.env.JWT_ACCESS_SECRET_KEY = 'unit-access-secret-0123456789abc';
process.env.JWT_REFRESH_SECRET_KEY = 'unit-refresh-secret-0123456789ab';
process.env.AUTH_COOKIE_PREFIX = 'nh_';

import { CompactEncrypt, SignJWT } from 'jose';
import { encrypt } from '../encryption_decryption/crypto-utils';
import { parseSetSearchPath, normaliseSearchPath } from '../tenant/tenant-search-path';
import { rewriteCookieHeader, toWireName } from './cookie-namespace';
import {
  decodePasswordLinkToken,
  issuePasswordLinkToken,
  verifyPasswordLinkToken,
} from './password-reset-token';
import {
  checkCookieBinding,
  readAccessClaims,
  sessionFingerprint,
} from './session-binding';
import { parseRefreshHashes, serialiseRefreshHashes } from './session-context';
import { runWithRequestContext, setRequestContextValue } from '../context/request-context.service';
import { appKey, tenantScopedKey } from '../redis/redis.service';

const secret = () => new TextEncoder().encode(process.env.JWT_ACCESS_SECRET_KEY!.padEnd(32, '0'));

async function accessToken(payload: object, exp = '1h') {
  const data = await new CompactEncrypt(new TextEncoder().encode(JSON.stringify(payload)))
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .encrypt(secret());
  return new SignJWT({ data }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(exp).sign(secret());
}

describe('cookie namespace', () => {
  it('maps prefixed cookies to canonical names and drops foreign auth cookies', () => {
    const { header, droppedForeign } = rewriteCookieHeader(
      'jwtToken=BILLING; nh_jwtToken=HRMS; theme=dark; session_id=B; nh_session_id=A',
      'nh_',
    );
    expect(header).toBe('jwtToken=HRMS; theme=dark; session_id=A');
    expect(droppedForeign).toEqual(['jwtToken', 'session_id']);
  });
  it('prefixes only managed cookies on the way out', () => {
    expect(toWireName('jwtToken', 'nh_')).toBe('nh_jwtToken');
    expect(toWireName('remembered_email', 'nh_')).toBe('remembered_email');
  });
});

describe('session binding', () => {
  const sid = '11111111-2222-3333-4444-555555555555';
  const cookiesFor = (o: Partial<Record<string, string>> = {}) => ({
    system_user_id: encrypt('42'),
    'x-organization-schema': encrypt('acme'),
    organization_id: encrypt('7'),
    session_id: sid,
    ...o,
  });

  it('accepts cookies that match the token', async () => {
    const t = await accessToken({ userId: 42, organizationSchema: 'acme', orgId: 7, sid, app: 'hrms' });
    const claims = await readAccessClaims(t);
    expect(checkCookieBinding(cookiesFor(), claims).ok).toBe(true);
  });

  it('rejects a schema cookie from another tenant', async () => {
    const t = await accessToken({ userId: 42, organizationSchema: 'acme', orgId: 7, sid, app: 'hrms' });
    const r = checkCookieBinding(cookiesFor({ 'x-organization-schema': encrypt('other') }), await readAccessClaims(t));
    expect(r.ok).toBe(false);
  });

  it('rejects a missing / corrupted schema cookie', async () => {
    const claims = await readAccessClaims(await accessToken({ userId: 42, organizationSchema: 'acme', app: 'hrms' }));
    expect(checkCookieBinding(cookiesFor({ 'x-organization-schema': undefined }), claims).ok).toBe(false);
    expect(checkCookieBinding(cookiesFor({ 'x-organization-schema': 'garbage' }), claims).ok).toBe(false);
  });

  it('rejects another user id, org id or session id', async () => {
    const claims = await readAccessClaims(await accessToken({ userId: 42, organizationSchema: 'acme', orgId: 7, sid, app: 'hrms' }));
    expect(checkCookieBinding(cookiesFor({ system_user_id: encrypt('43') }), claims).ok).toBe(false);
    expect(checkCookieBinding(cookiesFor({ organization_id: encrypt('8') }), claims).ok).toBe(false);
    expect(checkCookieBinding(cookiesFor({ session_id: 'other' }), claims).ok).toBe(false);
  });

  it('rejects tokens of another application', async () => {
    for (const app of ['billing', 'asset', undefined]) {
      const claims = await readAccessClaims(await accessToken({ userId: 42, organizationSchema: 'acme', app }));
      expect(checkCookieBinding(cookiesFor(), claims).ok).toBe(false);
    }
  });

  it('rejects forged tokens but reads authentic expired ones only on request', async () => {
    const forged = await new SignJWT({ data: 'x' }).setProtectedHeader({ alg: 'HS256' }).sign(new TextEncoder().encode('wrong'.padEnd(32, '0')));
    expect(await readAccessClaims(forged, { allowExpired: true })).toBeNull();
    const expired = await accessToken({ userId: 42, organizationSchema: 'acme', app: 'hrms' }, '-1s');
    expect(await readAccessClaims(expired)).toBeNull();
    expect((await readAccessClaims(expired, { allowExpired: true }))?.expired).toBe(true);
  });

  it('fingerprint is stable and does not reveal the id', () => {
    expect(sessionFingerprint(sid)).toBe(sessionFingerprint(sid));
    expect(sessionFingerprint(sid)).not.toContain('1111');
    expect(sessionFingerprint('other')).not.toBe(sessionFingerprint(sid));
  });
});

describe('password link tokens', () => {
  it('verify once, then become "used" after the password changes', async () => {
    const account = { user_id: 5, password: '$2b$10$old' };
    const token = await issuePasswordLinkToken(account, 'reset');
    expect(await verifyPasswordLinkToken(token, async () => account)).toEqual({ valid: true, userId: 5, purpose: 'reset' });
    const after = { user_id: 5, password: '$2b$10$new' };
    expect(await verifyPasswordLinkToken(token, async () => after)).toEqual({ valid: false, reason: 'used' });
  });
  it('rejects tampered and expired tokens', async () => {
    const token = await issuePasswordLinkToken({ user_id: 5 }, 'reset');
    expect((await decodePasswordLinkToken(token.slice(0, -2) + 'xx')).ok).toBe(false);
    const expired = await issuePasswordLinkToken({ user_id: 5 }, 'otp', '-1s');
    expect(await decodePasswordLinkToken(expired)).toEqual({ ok: false, reason: 'expired' });
  });
  it('a bare user id is not a token', async () => {
    expect((await decodePasswordLinkToken('12')).ok).toBe(false);
  });
});

describe('tenant search_path', () => {
  it('parses SET search_path statements', () => {
    expect(parseSetSearchPath('SET search_path TO org_acme, public')).toBe('org_acme, public');
    expect(parseSetSearchPath('set search_path = "org_x"')).toBe('"org_x"');
    expect(parseSetSearchPath('SELECT 1')).toBeNull();
    expect(parseSetSearchPath('SET search_path TO org_a; DROP TABLE x')).toBeNull();
    expect(normaliseSearchPath('org_a,public')).toBe('org_a, public');
  });
});

describe('tenant scoped redis keys', () => {
  it('prefixes keys with the request tenant', () => {
    expect(tenantScopedKey('roles:all')).toBe('roles:all');
    runWithRequestContext(() => {
      setRequestContextValue('schema', 'org_acme');
      expect(tenantScopedKey('roles:all')).toBe('org_acme:roles:all');
      expect(tenantScopedKey('org_acme:roles:all')).toBe('org_acme:roles:all');
    });
  });
  it('adds the application prefix so Asset keys on the same Redis are never touched', () => {
    delete process.env.REDIS_KEY_PREFIX;
    expect(appKey('org_acme:roles:all')).toBe('hrms:org_acme:roles:all');
    process.env.REDIS_KEY_PREFIX = 'hrms_test';
    expect(appKey('x')).toBe('hrms_test:x');
    process.env.REDIS_KEY_PREFIX = '*';
    expect(appKey('x')).toBe('hrms:x');
    delete process.env.REDIS_KEY_PREFIX;
  });
});

describe('refresh hash rotation format', () => {
  it('round-trips current / previous / rotatedAt', () => {
    const s = serialiseRefreshHashes({ current: 'sha256:a', previous: 'sha256:b', rotatedAt: 10 });
    expect(parseRefreshHashes(s)).toEqual({ current: 'sha256:a', previous: 'sha256:b', rotatedAt: 10 });
    expect(parseRefreshHashes('$2b$10$legacy')).toEqual({});
  });
});
