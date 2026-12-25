/**
 * NA-3843: phone rule for user import, matching manual entry for India:
 * 10 digits starting 6-9. A leading +91 is accepted and removed; spaces and
 * hyphens are ignored; blank is allowed.
 */
export function normalizeImportPhone(
  value: unknown,
): { valid: boolean; phone: string | null } {
  const raw =
    value === null || value === undefined
      ? ''
      : String(value).replace(/[\s-]/g, '');
  if (!raw) return { valid: true, phone: null };

  const phone = raw.startsWith('+91') ? raw.slice(3) : raw;
  return /^[6-9]\d{9}$/.test(phone)
    ? { valid: true, phone }
    : { valid: false, phone: null };
}
