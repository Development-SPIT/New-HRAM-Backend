import * as crypto from 'crypto';

// Load the secret key from environment variables
const secretKey = process.env.COOKIES_ENCRYPTION;

if (!secretKey) {
  throw new Error('COOKIES_ENCRYPTION is not defined in environment variables');
}

// Convert the key into a valid 256-bit key for AES-256
const key = crypto.createHash('sha256').update(secretKey).digest();

const GCM_IV_HEX_RE = /^[0-9a-f]{24}$/i;
const GCM_TAG_HEX_RE = /^[0-9a-f]{32}$/i;

/** Encrypts a string with AES-256-GCM: `gcm:<iv>:<tag>:<cipher>`. */
export function encrypt(data: string | null | undefined): string | null {
  if (!data || typeof data !== 'string') return null;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  let encrypted = cipher.update(data, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `gcm:${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * Decrypts an AES-256-GCM payload and throws when it was changed in any way.
 * Unlike Asset there is no AES-CBC fallback: HRMS has no old data, and CBC
 * values carry no integrity check.
 */
export function decrypt(encryptedData: string): string {
  const parts = String(encryptedData ?? '').split(':');
  if (parts.length !== 4 || parts[0] !== 'gcm') {
    throw new Error('Invalid GCM encrypted payload');
  }
  const [, ivHex, tagHex, cipherHex] = parts;
  if (!GCM_IV_HEX_RE.test(ivHex) || !GCM_TAG_HEX_RE.test(tagHex)) {
    throw new Error('Invalid GCM IV or authentication tag length');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivHex, 'hex'),
    { authTagLength: 16 },
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  let decrypted = decipher.update(cipherHex, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

/**
 * TypeORM transformer for secrets kept in the database (mail password, SMS
 * key): encrypted when saved, decrypted when read. A plain text value is
 * refused instead of being used.
 */
export const encryptedColumn = {
  to: (value: string | null | undefined): string | null => encrypt(value),
  from: (value: string | null): string | null =>
    value ? decrypt(value) : null,
};
