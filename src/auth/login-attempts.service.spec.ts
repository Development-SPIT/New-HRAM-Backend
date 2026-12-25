import { HttpException, HttpStatus } from '@nestjs/common';
import { LoginAttemptsService } from './login-attempts.service';

function createMockRedis() {
  const store = new Map<string, { val: number; ttl: number }>();
  return {
    incrWithExpiry: jest.fn(async (key: string, ttlSeconds: number) => {
      const cur = store.get(key)?.val ?? 0;
      const next = cur + 1;
      store.set(key, { val: next, ttl: ttlSeconds });
      return next;
    }),
    set: jest.fn(async (key: string, val: number, ttlSeconds: number) => {
      store.set(key, { val, ttl: ttlSeconds });
    }),
    ttl: jest.fn(async (key: string) => store.get(key)?.ttl ?? -2),
    del: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
}

describe('LoginAttemptsService', () => {
  it('allows failures 1..4 without cooldown or lock', async () => {
    const redis = createMockRedis();
    const svc = new LoginAttemptsService(redis as any);

    for (let i = 0; i < 4; i++) {
      await svc.recordFailure('User@Test.com');
    }
    await expect(svc.assertNotLocked('user@test.com')).resolves.toBeUndefined();
  });

  it('triggers 30s cooldown (429) on failure 5', async () => {
    const redis = createMockRedis();
    const svc = new LoginAttemptsService(redis as any);

    for (let i = 0; i < 5; i++) {
      await svc.recordFailure('user@test.com');
    }

    await expect(svc.assertNotLocked('USER@test.com')).rejects.toThrow(HttpException);
    try {
      await svc.assertNotLocked('USER@test.com');
    } catch (e: any) {
      expect(e.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(e.getResponse().message).toContain('30 seconds');
    }
  });

  it('triggers 15m lock (429) on failure 10', async () => {
    const redis = createMockRedis();
    const svc = new LoginAttemptsService(redis as any);

    for (let i = 0; i < 10; i++) {
      await svc.recordFailure('user@test.com');
    }

    try {
      await svc.assertNotLocked('user@test.com');
      fail('Expected 429');
    } catch (e: any) {
      expect(e.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(e.getResponse().message).toContain('900 seconds');
    }
  });

  it('clears cooldown and lock on clear()', async () => {
    const redis = createMockRedis();
    const svc = new LoginAttemptsService(redis as any);

    for (let i = 0; i < 10; i++) {
      await svc.recordFailure('user@test.com');
    }
    await svc.clear('user@test.com');
    await expect(svc.assertNotLocked('user@test.com')).resolves.toBeUndefined();
  });

  it('fails open (graceful fallback) when Redis is unavailable', async () => {
    const downRedis = {
      incrWithExpiry: jest.fn(async () => 0),
      set: jest.fn(async () => {}),
      ttl: jest.fn(async () => -2),
      del: jest.fn(async () => {}),
    };
    const svc = new LoginAttemptsService(downRedis as any);

    await expect(svc.recordFailure('user@test.com')).resolves.toBe(0);
    await expect(svc.assertNotLocked('user@test.com')).resolves.toBeUndefined();
  });
});
