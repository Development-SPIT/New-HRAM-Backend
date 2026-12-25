import { runWithRequestContext, setRequestContextValue } from '../context/request-context.service';
import { RedisService } from './redis.service';

/** Small in-memory stand-in for ioredis with only what the service calls. */
class FakeRedis {
  data = new Map<string, string>();
  get = async (k: string) => this.data.get(k) ?? null;
  set = async (k: string, v: string) => (this.data.set(k, v), 'OK');
  del = async (...keys: string[]) => keys.filter((k) => this.data.delete(k)).length;
  scan = async (_c: string, _m: string, match: string) => {
    const re = new RegExp(`^${match.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    return ['0', [...this.data.keys()].filter((k) => re.test(k))];
  };
}

describe('RedisService on a Redis shared with Asset', () => {
  let redis: FakeRedis;
  let service: RedisService;
  const inTenant = <T>(schema: string, fn: () => Promise<T>) =>
    runWithRequestContext(() => {
      setRequestContextValue('schema', schema);
      return fn();
    });

  beforeEach(() => {
    delete process.env.REDIS_KEY_PREFIX;
    redis = new FakeRedis();
    service = new RedisService();
    (service as any).client = redis;
    redis.data.set('org_acme:organization-users:1', '"asset"');
    redis.data.set('login-lock', '"asset"');
  });

  it('stores tenant and global keys under the HRMS prefix', async () => {
    await inTenant('org_acme', () => service.set('organization-users:1', 'hrms', 60));
    await service.setGlobal('login-lock', 'hrms', 60);
    expect(redis.data.get('hrms:org_acme:organization-users:1')).toBe('"hrms"');
    expect(redis.data.get('hrms:login-lock')).toBe('"hrms"');
    expect(redis.data.get('login-lock')).toBe('"asset"');
  });

  it('never reads or deletes Asset entries', async () => {
    await inTenant('org_acme', async () => {
      expect(await service.get('organization-users:1')).toBeNull();
      expect((await service.delByPattern('organization-users:*')).deletedCount).toBe(0);
    });
    expect((await service.delByPatternInTenant('org_acme', '*')).deletedCount).toBe(0);
    expect((await service.delByPatternInAllTenants('*')).deletedCount).toBe(0);
    expect(redis.data.size).toBe(2);
  });

  it('clears one tenant or, for cron jobs, all tenants', async () => {
    for (const org of ['org_a', 'org_b']) {
      await inTenant(org, () => service.set('organization-users:1', 1, 60));
    }
    await inTenant('org_a', () => service.delByPattern('organization-users:*'));
    expect(redis.data.has('hrms:org_b:organization-users:1')).toBe(true);
    expect((await service.delByPatternInAllTenants('organization-users:*')).deletedCount).toBe(1);
  });
});
