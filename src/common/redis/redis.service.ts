import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { currentTenantSchema } from '../context/request-context.service';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';

/**
 * Every key is namespaced by the tenant schema of the current request
 * (`org_12:<key>`). Several services cached tenant data under global keys
 * (`orgnization-roles:<search>`, `statuses-count:<filters>`, …), so tenant B
 * could be served tenant A's roles or counts for the cache TTL. Prefixing here
 * fixes every existing call site at once. Code running outside a request
 * (cron, bootstrap) has no tenant and keeps keys without a schema; `*Global`
 * variants exist for the rare key that is intentionally shared.
 *
 * On top of that every key starts with the application prefix (`hrms:`). Asset
 * uses the same schema names and key names, so without it both products would
 * read and delete each other's entries on a shared Redis server.
 */
export function tenantScopedKey(key: string): string {
  const schema = currentTenantSchema();
  if (!schema) return key;
  const prefix = `${schema}:`;
  return key.startsWith(prefix) ? key : `${prefix}${key}`;
}

/** `REDIS_KEY_PREFIX`, default `hrms`. An invalid value falls back to the default. */
export function appKey(key: string): string {
  const raw = (process.env.REDIS_KEY_PREFIX ?? '').trim();
  return `${/^[A-Za-z0-9_-]{2,30}$/.test(raw) ? raw : 'hrms'}:${key}`;
}

const scopedKey = (key: string): string => appKey(tenantScopedKey(key));

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client: Redis;

  onModuleInit() {
    this.client = new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT) || 6379,
      password: process.env.REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: 3,
      lazyConnect: true,
      enableOfflineQueue: false,   // don't queue if Redis is down
    });

    this.client.on('error', (err) =>
      console.error('[Redis] connection error:', err.message)
    );
  }

  async incr(key: string): Promise<number> {
    try {
      return await this.client.incr(scopedKey(key));
    } catch {
      return 0;
    }
  }

  async incrWithExpiry(key: string, ttlSeconds: number): Promise<number> {
    try {
      const scoped = scopedKey(key);
      const val = await this.client.incr(scoped);
      if (val === 1 || (await this.client.ttl(scoped)) === -1) {
        await this.client.expire(scoped, ttlSeconds);
      }
      return val;
    } catch {
      return 0;
    }
  }

  async ttl(key: string): Promise<number> {
    try {
      return await this.client.ttl(scopedKey(key));
    } catch {
      return -2;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const val = await this.client.get(scopedKey(key));
      return val ? (JSON.parse(val) as T) : null;
    } catch { return null; }   // graceful fallback — never crash
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.client.set(scopedKey(key), JSON.stringify(value), 'EX', ttlSeconds);
    } catch { /* non-fatal */ }
  }

  /**
   * Distributed lock (SET NX EX). Returns true when acquired. If Redis is
   * unreachable it returns TRUE so callers keep working on a single node
   * (availability over strict exclusivity) — the caller's own in-process
   * guard still applies.
   */
  async tryLock(key: string, ttlSeconds: number): Promise<boolean> {
    try {
      const res = await this.client.set(scopedKey(key), '1', 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    } catch {
      return true;
    }
  }

  async releaseLock(key: string): Promise<void> {
    try { await this.client.del(scopedKey(key)); } catch { /* non-fatal */ }
  }

  async del(key: string): Promise<void> {
    try { await this.client.del(scopedKey(key)); } catch { /* non-fatal */ }
  }

  /** Un-scoped variants — only for keys that are deliberately shared by all tenants. */
  async getGlobal<T>(key: string): Promise<T | null> {
    try {
      const val = await this.client.get(appKey(key));
      return val ? (JSON.parse(val) as T) : null;
    } catch { return null; }
  }

  async setGlobal(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try { await this.client.set(appKey(key), JSON.stringify(value), 'EX', ttlSeconds); } catch { /* non-fatal */ }
  }

  async delGlobal(key: string): Promise<void> {
    try { await this.client.del(appKey(key)); } catch { /* non-fatal */ }
  }

  /** Deletes every key that matches an already prefixed pattern, without blocking Redis (SCAN, not KEYS). */
  private async deleteMatching(match: string): Promise<number> {
    let cursor = '0';
    let deleted = 0;
    do {
      const [next, keys] = await this.client.scan(cursor, 'MATCH', match, 'COUNT', 500);
      cursor = next;
      if (keys.length) deleted += await this.client.del(...keys);
    } while (cursor !== '0');
    return deleted;
  }

  async delByPattern(pattern: string): Promise<{ success: boolean; deletedCount: number; error?: string }> {
    try {
      return { success: true, deletedCount: await this.deleteMatching(scopedKey(pattern)) };
    } catch (error) {
      console.error(`[Redis] Failed to delete pattern ${pattern}:`, safeErrorMessage(error));
      return { success: false, deletedCount: 0, error: safeErrorMessage(error) };
    }
  }

  /**
   * Invalidate a pattern inside one tenant explicitly — for code that runs
   * before the request's tenant is known (login, password links).
   */
  async delByPatternInTenant(schema: string, pattern: string) {
    if (!/^org_[A-Za-z0-9_]+$/.test(schema || '')) return { success: false, deletedCount: 0 };
    try {
      return { success: true, deletedCount: await this.deleteMatching(appKey(`${schema}:${pattern}`)) };
    } catch (error) {
      return { success: false, deletedCount: 0, error: safeErrorMessage(error) };
    }
  }

  /** Same pattern in every tenant — for cron jobs, which have no tenant of their own. */
  async delByPatternInAllTenants(pattern: string) {
    try {
      return { success: true, deletedCount: await this.deleteMatching(appKey(`org_*:${pattern}`)) };
    } catch (error) {
      return { success: false, deletedCount: 0, error: safeErrorMessage(error) };
    }
  }

  onModuleDestroy() {
    this.client.disconnect();
  }
}
