import { createHash, createHmac, timingSafeEqual } from 'crypto';

/** Default replay window: 5 minutes (clock skew + network delay). */
export const INTERNAL_HMAC_MAX_SKEW_MS = 5 * 60 * 1000;

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function canonicalBody(body: unknown): string {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  if (
    !Array.isArray(body) &&
    typeof body === 'object' &&
    Object.keys(body as Record<string, unknown>).length === 0
  ) {
    return '';
  }
  return JSON.stringify(body);
}

/**
 * Constant-time string equality check.
 */
export function constantTimeMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Returns active internal API keys in priority order:
 * current BILLING_INTERNAL_API_KEY and optional BILLING_INTERNAL_API_KEY_PREVIOUS
 * (for zero-downtime key rotation).
 */
export function getValidInternalApiKeys(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const keys = [
    (env.BILLING_INTERNAL_API_KEY ?? '').trim(),
    (env.BILLING_INTERNAL_API_KEY_PREVIOUS ?? '').trim(),
  ].filter(Boolean);
  return Array.from(new Set(keys));
}

/**
 * Builds HMAC-SHA256 headers for outgoing server-to-server HTTP requests.
 * Canonical string: "<timestampMs>.<METHOD>.<path>.<sha256(body)>"
 */
export function signInternalRequest(
  secret: string,
  method: string,
  path: string,
  body?: unknown,
  timestampMs: number = Date.now(),
): { 'X-API-KEY': string; 'X-TIMESTAMP': string; 'X-SIGNATURE': string } {
  const cleanPath = String(path || '').split('?')[0];
  const canonical = `${timestampMs}.${method.toUpperCase()}.${cleanPath}.${sha256Hex(canonicalBody(body))}`;
  const signature = createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
  return {
    'X-API-KEY': secret,
    'X-TIMESTAMP': String(timestampMs),
    'X-SIGNATURE': signature,
  };
}

/**
 * Convenience wrapper for outgoing server-to-server HTTP calls.
 * Reads BILLING_INTERNAL_API_KEY from env and signs the request with HMAC-SHA256.
 */
export function buildInternalHeaders(
  method: string,
  path: string,
  body?: unknown,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const secret = (env.BILLING_INTERNAL_API_KEY ?? '').trim();
  if (!secret) return {};
  return signInternalRequest(secret, method, path, body);
}

/**
 * Verifies X-TIMESTAMP and X-SIGNATURE against a matched internal API key.
 */
export function verifyInternalSignature(params: {
  secret: string;
  method: string;
  path: string;
  body?: unknown;
  timestampHeader?: string;
  signatureHeader?: string;
  nowMs?: number;
  maxSkewMs?: number;
}): { ok: boolean; reason?: string } {
  const tsRaw = (params.timestampHeader ?? '').trim();
  const sigRaw = (params.signatureHeader ?? '').trim();
  if (!tsRaw || !sigRaw) {
    return { ok: false, reason: 'missing_hmac_headers' };
  }

  const ts = Number(tsRaw);
  if (!Number.isFinite(ts) || ts <= 0) {
    return { ok: false, reason: 'invalid_timestamp' };
  }

  const now = params.nowMs ?? Date.now();
  const skew = params.maxSkewMs ?? INTERNAL_HMAC_MAX_SKEW_MS;
  if (Math.abs(now - ts) > skew) {
    return { ok: false, reason: 'stale_timestamp' };
  }

  const cleanPath = String(params.path || '').split('?')[0];
  const canonical = `${tsRaw}.${params.method.toUpperCase()}.${cleanPath}.${sha256Hex(canonicalBody(params.body))}`;
  const expected = createHmac('sha256', params.secret)
    .update(canonical, 'utf8')
    .digest('hex');

  if (!constantTimeMatch(expected, sigRaw)) {
    return { ok: false, reason: 'signature_mismatch' };
  }

  return { ok: true };
}
