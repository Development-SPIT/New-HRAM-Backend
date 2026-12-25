import * as crypto from 'crypto';

const TEST_SECRET = 'test-cookies-encryption-secret-32-chars-minimum!';
process.env.COOKIES_ENCRYPTION = TEST_SECRET;

import { decrypt, encrypt, encryptedColumn } from './crypto-utils';

describe('crypto-utils (AES-256-GCM, full tag only)', () => {
  it('encrypts with gcm: prefix and round-trips cleanly', () => {
    const cipher = encrypt('org_42:user_7');
    expect(cipher).toMatch(/^gcm:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(decrypt(cipher!)).toBe('org_42:user_7');
  });

  it('produces different ciphertext for identical inputs (random IV)', () => {
    expect(encrypt('same-value')).not.toBe(encrypt('same-value'));
  });

  it('returns null for empty/null/undefined inputs', () => {
    expect(encrypt(null)).toBeNull();
    expect(encrypt(undefined)).toBeNull();
    expect(encrypt('')).toBeNull();
  });

  it('rejects tampered GCM ciphertext', () => {
    const parts = encrypt('sensitive')!.split(':');
    const last = parts[3];
    parts[3] = (last[0] === '0' ? '1' : '0') + last.slice(1);
    expect(() => decrypt(parts.join(':'))).toThrow();
  });

  it('rejects truncated GCM authentication tags (4, 8, and 12 bytes)', () => {
    const valid = encrypt('sensitive')!.split(':');
    for (const hexLen of [8, 16, 24]) {
      const truncated = [valid[0], valid[1], valid[2].slice(0, hexLen), valid[3]].join(':');
      expect(() => decrypt(truncated)).toThrow(/tag length/i);
    }
  });

  it('refuses aes-256-cbc values, which carry no integrity check', () => {
    const key = crypto.createHash('sha256').update(TEST_SECRET).digest();
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    const cbc = cipher.update('org_42', 'utf8', 'hex') + cipher.final('hex');
    expect(() => decrypt(`${iv.toString('hex')}:${cbc}`)).toThrow();
  });

  it('encrypts secret columns when saved and refuses plain text when read', () => {
    const stored = encryptedColumn.to('smtp-secret');
    expect(stored).toMatch(/^gcm:/);
    expect(encryptedColumn.from(stored)).toBe('smtp-secret');
    expect(encryptedColumn.from(null)).toBeNull();
    expect(() => encryptedColumn.from('smtp-secret')).toThrow();
  });
});
