const SECRET_FIELDS = new Set([
  'password',
  'otp',
  'otp_expiry',
  'refreshToken',
  'refresh_token',
  'smtpPassword',
  'smtp_password',
  'api_key',
]);

/**
 * Express "json replacer": secrets are left out of every JSON response, also
 * when a service returns a whole database record.
 */
export function hideSecrets(key: string, value: unknown): unknown {
  return SECRET_FIELDS.has(key) ? undefined : value;
}
