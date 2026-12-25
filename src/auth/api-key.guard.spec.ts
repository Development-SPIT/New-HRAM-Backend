import { describe, expect, it, afterEach } from '@jest/globals';
import { UnauthorizedException } from '@nestjs/common';
import { ApiKeyGuard } from './api-key.guard';

const ctx = (headers: Record<string, string | undefined>): any => ({
  switchToHttp: () => ({ getRequest: () => ({ headers }) }),
});

describe('ApiKeyGuard', () => {
  const saved = { c: process.env.CORS_ORIGINS, j: process.env.JWT_SECRET };
  afterEach(() => {
    process.env.CORS_ORIGINS = saved.c;
    process.env.JWT_SECRET = saved.j;
    if (saved.c === undefined) delete process.env.CORS_ORIGINS;
    if (saved.j === undefined) delete process.env.JWT_SECRET;
  });
  const guard = new ApiKeyGuard();
  const setup = () => {
    process.env.CORS_ORIGINS = 'https://app.example.com, https://billing.example.com/';
    process.env.JWT_SECRET = 'a-strong-server-secret-value';
  };

  it('lets an allowed Origin through, whatever X-API-KEY says', () => {
    setup();
    expect(guard.canActivate(ctx({ origin: 'https://app.example.com', 'x-api-key': 'test-api-key' }))).toBe(true);
    expect(guard.canActivate(ctx({ origin: 'https://billing.example.com' }))).toBe(true);
  });

  it('uses Referer when there is no Origin', () => {
    setup();
    expect(guard.canActivate(ctx({ referer: 'https://app.example.com/assets/list?x=1' }))).toBe(true);
    expect(() => guard.canActivate(ctx({ referer: 'https://evil.example.net/page' }))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx({ referer: 'not a url' }))).toThrow(UnauthorizedException);
  });

  it('rejects another website even with the old public key', () => {
    setup();
    expect(() => guard.canActivate(ctx({ origin: 'https://evil.example.net', 'x-api-key': 'test-api-key' }))).toThrow(UnauthorizedException);
  });

  it('accepts the real key from non-browser callers, rejects a wrong or missing one', () => {
    setup();
    expect(guard.canActivate(ctx({ 'x-api-key': 'a-strong-server-secret-value' }))).toBe(true);
    expect(() => guard.canActivate(ctx({ 'x-api-key': 'test-api-key' }))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx({}))).toThrow(UnauthorizedException);
  });

  it('fails closed when JWT_SECRET is not set', () => {
    process.env.CORS_ORIGINS = 'https://app.example.com';
    delete process.env.JWT_SECRET;
    expect(() => guard.canActivate(ctx({}))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(ctx({ 'x-api-key': 'undefined' }))).toThrow(UnauthorizedException);
  });

  it('uses the localhost default when CORS_ORIGINS is not set', () => {
    delete process.env.CORS_ORIGINS;
    process.env.JWT_SECRET = 'x-secret-value-123';
    expect(guard.canActivate(ctx({ origin: 'http://localhost:3006' }))).toBe(true);
    expect(() => guard.canActivate(ctx({ origin: 'http://localhost:3999' }))).toThrow(UnauthorizedException);
  });
});
