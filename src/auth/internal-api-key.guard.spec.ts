import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { InternalApiKeyGuard } from './internal-api-key.guard';

function mockContext(apiKey?: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: apiKey !== undefined ? { 'x-api-key': apiKey } : {},
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('InternalApiKeyGuard', () => {
  const guard = new InternalApiKeyGuard();
  const prevEnv = process.env.BILLING_INTERNAL_API_KEY;

  afterEach(() => {
    if (prevEnv === undefined) delete process.env.BILLING_INTERNAL_API_KEY;
    else process.env.BILLING_INTERNAL_API_KEY = prevEnv;
  });

  it('throws 401 when BILLING_INTERNAL_API_KEY is not set', () => {
    delete process.env.BILLING_INTERNAL_API_KEY;
    expect(() => guard.canActivate(mockContext('any-key'))).toThrow(UnauthorizedException);
  });

  it('throws 401 when X-API-KEY header is missing', () => {
    process.env.BILLING_INTERNAL_API_KEY = 'super-secret-billing-key-123456';
    expect(() => guard.canActivate(mockContext())).toThrow(UnauthorizedException);
  });

  it('throws 401 when X-API-KEY header is wrong', () => {
    process.env.BILLING_INTERNAL_API_KEY = 'super-secret-billing-key-123456';
    expect(() => guard.canActivate(mockContext('wrong-key'))).toThrow(UnauthorizedException);
  });

  it('returns true when X-API-KEY matches BILLING_INTERNAL_API_KEY', () => {
    process.env.BILLING_INTERNAL_API_KEY = 'super-secret-billing-key-123456';
    expect(guard.canActivate(mockContext('super-secret-billing-key-123456'))).toBe(true);
  });
});

