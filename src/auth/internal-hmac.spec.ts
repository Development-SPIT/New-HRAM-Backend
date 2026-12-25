import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { InternalApiKeyGuard } from './internal-api-key.guard';
import { signInternalRequest } from './internal-hmac';

function mockCtx(req: {
  headers: Record<string, string>;
  method?: string;
  originalUrl?: string;
  body?: unknown;
}): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'POST',
        originalUrl: '/internal/sync',
        body: { orgId: 10 },
        ...req,
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('InternalApiKeyGuard (rotation + HMAC replay protection)', () => {
  const guard = new InternalApiKeyGuard();
  const CURRENT = 'current-key-secret-value-1234567890';
  const PREVIOUS = 'previous-key-secret-value-1234567890';

  beforeEach(() => {
    process.env.BILLING_INTERNAL_API_KEY = CURRENT;
    delete process.env.BILLING_INTERNAL_API_KEY_PREVIOUS;
    delete process.env.INTERNAL_HMAC_MODE;
  });

  afterEach(() => {
    delete process.env.BILLING_INTERNAL_API_KEY;
    delete process.env.BILLING_INTERNAL_API_KEY_PREVIOUS;
    delete process.env.INTERNAL_HMAC_MODE;
  });

  it('accepts previous key during zero-downtime rotation', () => {
    process.env.BILLING_INTERNAL_API_KEY_PREVIOUS = PREVIOUS;
    expect(guard.canActivate(mockCtx({ headers: { 'x-api-key': PREVIOUS } }))).toBe(true);
  });

  it('accepts valid HMAC signed request', () => {
    const signed = signInternalRequest(CURRENT, 'POST', '/internal/sync', { orgId: 10 });
    expect(
      guard.canActivate(
        mockCtx({
          headers: {
            'x-api-key': signed['X-API-KEY'],
            'x-timestamp': signed['X-TIMESTAMP'],
            'x-signature': signed['X-SIGNATURE'],
          },
        }),
      ),
    ).toBe(true);
  });

  it('rejects stale timestamp (> 5 min old)', () => {
    const oldTs = Date.now() - 6 * 60 * 1000;
    const signed = signInternalRequest(CURRENT, 'POST', '/internal/sync', { orgId: 10 }, oldTs);
    expect(() =>
      guard.canActivate(
        mockCtx({
          headers: {
            'x-api-key': signed['X-API-KEY'],
            'x-timestamp': signed['X-TIMESTAMP'],
            'x-signature': signed['X-SIGNATURE'],
          },
        }),
      ),
    ).toThrow(UnauthorizedException);
  });

  it('rejects tampered request body', () => {
    const signed = signInternalRequest(CURRENT, 'POST', '/internal/sync', { orgId: 10 });
    expect(() =>
      guard.canActivate(
        mockCtx({
          body: { orgId: 999 },
          headers: {
            'x-api-key': signed['X-API-KEY'],
            'x-timestamp': signed['X-TIMESTAMP'],
            'x-signature': signed['X-SIGNATURE'],
          },
        }),
      ),
    ).toThrow(UnauthorizedException);
  });

  it('accepts valid HMAC signed GET request when Express provides empty req.body {}', () => {
    const signed = signInternalRequest(
      CURRENT,
      'GET',
      '/notification-events/get-notifications-by-event-for-asset',
      undefined,
    );
    expect(
      guard.canActivate(
        mockCtx({
          method: 'GET',
          originalUrl: '/notification-events/get-notifications-by-event-for-asset?event_id=1',
          body: {},
          headers: {
            'x-api-key': signed['X-API-KEY'],
            'x-timestamp': signed['X-TIMESTAMP'],
            'x-signature': signed['X-SIGNATURE'],
          },
        }),
      ),
    ).toBe(true);
  });

  it('requires HMAC headers when INTERNAL_HMAC_MODE=enforce', () => {
    process.env.INTERNAL_HMAC_MODE = 'enforce';
    expect(() =>
      guard.canActivate(mockCtx({ headers: { 'x-api-key': CURRENT } })),
    ).toThrow(UnauthorizedException);
  });
});
