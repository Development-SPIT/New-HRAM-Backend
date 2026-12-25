import 'reflect-metadata';
import { Controller, Get, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard, ThrottlerModule, Throttle } from '@nestjs/throttler';
import { AuthThrottle, UserThrottlerGuard, accountThrottler, accountIdentifier } from './account-throttle';

@Controller('auth')
class Fake {
  @AuthThrottle() @Post('login') login() { return { ok: true }; }
  @AuthThrottle(10) @Post('reset') reset() { return { ok: true }; }
  @AuthThrottle() @Get('validate') validate() { return { ok: true }; }
  @Throttle({ default: { limit: 3, ttl: 60000 } }) @Post('ip-only') ipOnly() { return { ok: true }; }
  @Get('plain') plain() { return { ok: true }; }
}

async function start(global: boolean) {
  const mod = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }, accountThrottler])],
    controllers: [Fake],
    providers: global ? [{ provide: APP_GUARD, useClass: ThrottlerGuard }] : [],
  }).compile();
  const app = mod.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', 'loopback');
  await app.listen(0);
  const url = (await app.getUrl()).replace('[::1]', 'localhost');
  return { app, url };
}
const post = (url: string, p: string, body: any, ip = '203.0.113.1') =>
  fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }).then((r) => r.status);

describe('two-layer auth throttle (global guard, like Asset)', () => {
  let app: any, url: string;
  beforeEach(async () => ({ app, url } = await start(true)));
  afterEach(async () => app.close());

  it('same email from one IP: 5 pass, 6th is 429', async () => {
    const c: number[] = [];
    for (let i = 0; i < 6; i++) c.push(await post(url, '/auth/login', { email: 'a@x.com' }));
    expect(c).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it('email is case/space insensitive', async () => {
    for (let i = 0; i < 5; i++) await post(url, '/auth/login', { email: 'a@x.com' });
    expect(await post(url, '/auth/login', { email: '  A@X.com ' })).toBe(429);
  });

  it('6 colleagues behind ONE office IP can all sign in (own buckets)', async () => {
    for (let i = 1; i <= 6; i++) expect(await post(url, '/auth/login', { email: `u${i}@x.com` })).toBe(201);
  });

  it('one IP spraying many emails is stopped at 30/min', async () => {
    const c: number[] = [];
    for (let i = 0; i < 32; i++) c.push(await post(url, '/auth/login', { email: `spray${i}@x.com` }));
    expect(c.slice(0, 30).every((s) => s === 201)).toBe(true);
    expect(c[30]).toBe(429);
  });

  it('same email from a different IP has its own bucket', async () => {
    for (let i = 0; i < 6; i++) await post(url, '/auth/login', { email: 'a@x.com' }, '203.0.113.1');
    expect(await post(url, '/auth/login', { email: 'a@x.com' }, '203.0.113.2')).toBe(201);
  });

  it('custom account limit (10) works', async () => {
    const c: number[] = [];
    for (let i = 0; i < 11; i++) c.push(await post(url, '/auth/reset', { token: 'abc' }));
    expect(c.filter((s) => s === 201).length).toBe(10);
    expect(c[10]).toBe(429);
  });

  it('works with token in query string and user_id', async () => {
    for (let i = 0; i < 5; i++) expect((await fetch(url + '/auth/validate?token=t1')).status).toBe(200);
    expect((await fetch(url + '/auth/validate?token=t1')).status).toBe(429);
    expect(await post(url, '/auth/login', { user_id: 7 })).toBe(201);
  });

  it('no identifier -> only the IP layer applies (no surprise 429 at 5)', async () => {
    for (let i = 0; i < 10; i++) expect(await post(url, '/auth/login', {})).toBe(201);
  });

  it('routes without @AuthThrottle ignore the account layer', async () => {
    for (let i = 0; i < 20; i++) expect((await fetch(url + '/auth/plain')).status).toBe(200);
    const c: number[] = [];
    for (let i = 0; i < 4; i++) c.push(await post(url, '/auth/ip-only', { email: 'z@x.com' }));
    expect(c).toEqual([201, 201, 201, 429]);
  });

  it('identifier is hashed and cookie is used for OTP step', () => {
    const a = accountIdentifier({ body: {}, cookies: { otp_pending: 'jwt-1' } });
    expect(a).toMatch(/^a:[0-9a-f]{24}$/);
    expect(a).not.toContain('jwt');
    expect(accountIdentifier({ body: {} })).toBeNull();
  });
});

describe('guard only on the controller (like Billing)', () => {
  it('still works when ThrottlerGuard is not global', async () => {
    const { UseGuards } = require('@nestjs/common');
    @UseGuards(ThrottlerGuard)
    @Controller('b')
    class B { @AuthThrottle() @Post('login') login() { return {}; } }
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 300 }, accountThrottler])],
      controllers: [B],
    }).compile();
    const app = mod.createNestApplication<NestExpressApplication>();
    await app.listen(0);
    const url = (await app.getUrl()).replace('[::1]', 'localhost');
    const c: number[] = [];
    for (let i = 0; i < 6; i++) c.push(await post(url, '/b/login', { email: 'q@x.com' }, '203.0.113.9'));
    expect(c[5]).toBe(429);
    expect(await post(url, '/b/login', { email: 'other@x.com' }, '203.0.113.9')).toBe(201);
    await app.close();
  });
});

describe('normal limit per signed-in user', () => {
  let app: any, url: string;
  beforeEach(async () => {
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }, accountThrottler])],
      controllers: [Fake],
      providers: [{ provide: APP_GUARD, useClass: UserThrottlerGuard }],
    }).compile();
    app = mod.createNestApplication<NestExpressApplication>();
    // Stands in for sessionBindingMiddleware, which sets the verified claims.
    app.use((req: any, _res: any, next: () => void) => {
      if (req.headers['x-test-user']) req.sessionClaims = { userId: Number(req.headers['x-test-user']) };
      next();
    });
    await app.listen(0);
    url = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterEach(async () => app.close());
  const call = (p: string, user?: string, cookie?: string) =>
    fetch(url + p, {
      method: 'POST',
      headers: { ...(user ? { 'x-test-user': user } : {}), ...(cookie ? { cookie } : {}) },
    }).then((r) => r.status);

  it('colleagues behind one IP have their own bucket', async () => {
    for (let i = 0; i < 3; i++) expect(await call('/auth/ip-only', '1')).toBe(201);
    expect(await call('/auth/ip-only', '1')).toBe(429);
    expect(await call('/auth/ip-only', '2')).toBe(201);
  });

  it('visitors without a verified session share the IP bucket', async () => {
    for (let i = 0; i < 3; i++) await call('/auth/ip-only', undefined, `system_user_id=${i}`);
    expect(await call('/auth/ip-only', undefined, 'system_user_id=9')).toBe(429);
  });

  it('sign-in style routes stay limited per IP for signed-in users too', async () => {
    for (let i = 0; i < 30; i++) expect(await call('/auth/reset', String(i + 1))).toBe(201);
    expect(await call('/auth/reset', '99')).toBe(429);
  });
});
