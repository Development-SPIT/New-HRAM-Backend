import {
  redactEmail,
  resetWebhookCooldownsForTest,
  sanitizeLogDetails,
  SecurityLogger,
} from './security-logger';

describe('SecurityLogger', () => {
  const savedWebhook = process.env.SECURITY_ALERT_WEBHOOK_URL;
  const savedFetch = global.fetch;

  afterEach(() => {
    jest.restoreAllMocks();
    resetWebhookCooldownsForTest();
    global.fetch = savedFetch;
    if (savedWebhook === undefined) delete process.env.SECURITY_ALERT_WEBHOOK_URL;
    else process.env.SECURITY_ALERT_WEBHOOK_URL = savedWebhook;
  });

  it('masks email addresses safely', () => {
    expect(redactEmail('alice@example.com')).toBe('a***@example.com');
    expect(redactEmail('')).toBe('***');
    expect(redactEmail(null)).toBe('***');
  });

  it('redacts sensitive keys and strips query strings from route', () => {
    const out = sanitizeLogDetails({
      userId: 12,
      password: 'secret',
      otp: '123456',
      jwtToken: 'abc',
      cookie: 'raw',
      route: '/accept-invite?token=secret123',
    });
    expect(out.userId).toBe(12);
    expect(out.route).toBe('/accept-invite');
    expect(out.password).toBe('[REDACTED]');
    expect(out.otp).toBe('[REDACTED]');
    expect(out.jwtToken).toBe('[REDACTED]');
    expect(out.cookie).toBe('[REDACTED]');
  });

  it('emits structured JSON logs and rate-limits webhook alerts to 1/min per event+ip', () => {
    process.env.SECURITY_ALERT_WEBHOOK_URL = 'https://hooks.example.com/alert';
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchMock = jest.fn().mockResolvedValue({ ok: true } as any);
    global.fetch = fetchMock as any;

    SecurityLogger.log('hrms-backend', 'INVALID_INTERNAL_API_KEY', 'critical', {
      ip: '10.0.0.1',
      route: '/support/sync-ticket-status?x=1',
      status: 401,
    });
    SecurityLogger.log('hrms-backend', 'INVALID_INTERNAL_API_KEY', 'critical', {
      ip: '10.0.0.1',
      route: '/support/sync-ticket-status?x=2',
      status: 401,
    });
    SecurityLogger.log('hrms-backend', 'INVALID_INTERNAL_API_KEY', 'critical', {
      ip: '10.0.0.2',
      route: '/support/sync-ticket-status',
      status: 401,
    });

    expect(warnSpy).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const parsed = JSON.parse(warnSpy.mock.calls[0][0]);
    expect(parsed.route).toBe('/support/sync-ticket-status');
  });
});
