export type SecurityEventType =
  | 'AUTH_LOGIN_FAILED'
  | 'AUTH_ACCOUNT_LOCKED'
  | 'AUTH_OTP_FAILED'
  | 'AUTH_OTP_LOCKED'
  | 'AUTH_REFRESH_REUSE'
  | 'ACCESS_DENIED_403'
  | 'ROLE_CHANGED'
  | 'USER_CHANGED'
  | 'DATA_EXPORTED'
  | 'INVALID_INTERNAL_API_KEY';

export type SecuritySeverity = 'info' | 'warn' | 'critical';

export interface SecurityLogDetails {
  ip?: string;
  userId?: string | number;
  orgId?: string | number;
  route?: string;
  method?: string;
  status?: number;
  reason?: string;
  [key: string]: unknown;
}

const SENSITIVE_KEY_RE = /(password|otp|token|secret|cookie|authorization|jwt|session_?id)/i;
const IMMEDIATE_ALERT_EVENTS = new Set<SecurityEventType>([
  'AUTH_REFRESH_REUSE',
  'INVALID_INTERNAL_API_KEY',
]);
const WEBHOOK_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_ENTRIES = 1000;
const webhookCooldowns = new Map<string, number>();

export function resetWebhookCooldownsForTest(): void {
  webhookCooldowns.clear();
}

/** Masks an email address for logs (e.g. `s***@example.com`). */
export function redactEmail(email?: string | null): string {
  const trimmed = (email ?? '').trim();
  const at = trimmed.indexOf('@');
  if (at <= 0) return '***';
  return `${trimmed[0]}***${trimmed.slice(at)}`;
}

/** Strips sensitive keys and query strings before emitting structured security logs. */
export function sanitizeLogDetails(details: SecurityLogDetails = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (v === undefined) continue;
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else if (k === 'route' && typeof v === 'string') {
      out[k] = v.split('?')[0];
    } else {
      out[k] = v;
    }
  }
  return out;
}

function shouldSendWebhook(event: SecurityEventType, ip: unknown): boolean {
  const now = Date.now();
  const key = `${event}:${typeof ip === 'string' && ip ? ip : 'unknown'}`;
  const last = webhookCooldowns.get(key) ?? 0;
  if (now - last < WEBHOOK_COOLDOWN_MS) {
    return false;
  }
  if (webhookCooldowns.size >= MAX_COOLDOWN_ENTRIES) {
    webhookCooldowns.clear();
  }
  webhookCooldowns.set(key, now);
  return true;
}

function dispatchWebhookAlert(event: SecurityEventType, payload: Record<string, unknown>): void {
  const url = (process.env.SECURITY_ALERT_WEBHOOK_URL ?? '').trim();
  if (!url || (!url.startsWith('https://') && !url.startsWith('http://'))) return;
  if (typeof fetch !== 'function') return;
  if (!shouldSendWebhook(event, payload.ip)) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  void fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: controller.signal,
  })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
}

export class SecurityLogger {
  static log(
    service: 'hrms-backend',
    event: SecurityEventType,
    severity: SecuritySeverity,
    details: SecurityLogDetails = {},
  ): Record<string, unknown> {
    const entry = {
      ts: new Date().toISOString(),
      level: severity,
      service,
      event,
      ...sanitizeLogDetails(details),
    };
    const line = JSON.stringify(entry);
    if (severity === 'info') {
      console.log(line);
    } else {
      console.warn(line);
    }

    if (IMMEDIATE_ALERT_EVENTS.has(event)) {
      dispatchWebhookAlert(event, entry);
    }
    return entry;
  }
}
