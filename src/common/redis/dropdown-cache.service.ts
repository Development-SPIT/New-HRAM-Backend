import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { RequestContextService } from '../context/request-context.service';
import { RedisService } from './redis.service';

/**
 * DropdownCacheService
 * -------------------------------------------------------------------------
 * A small, tenant-aware read-through cache dedicated to "dropdown" / "options"
 * endpoints (Branch, Department, Roles, …).
 *
 * Design goals:
 *  - Multi-tenant safe: every key is namespaced by the resolved org schema, so
 *    one tenant can never read another tenant's options.
 *  - Instant, correct invalidation: each (schema, entity) pair carries a version
 *    counter. A mutation simply bumps that counter (INCR), which makes every
 *    previously-cached key for that entity unreachable. A short TTL is kept only
 *    as a safety net.
 *  - Zero behaviour change: if Redis is unavailable, getOrSet() transparently
 *    falls back to computing the value directly (RedisService already swallows
 *    errors and returns null), so callers behave exactly as before.
 *
 * Usage in a service:
 *
 *   return this.dropdownCache.getOrSet('branch', params, () =>  <original query>);
 *
 * And on create/update/delete of that entity:
 *
 *   await this.dropdownCache.invalidate('branch');
 */
@Injectable()
export class DropdownCacheService {
  private readonly PREFIX = 'dropdown';

  /**
   * SHAPE version of the cached PAYLOADS — not the data.
   *
   * The per-entity version counter below is bumped by MUTATIONS (a new branch,
   * a renamed department). It is NOT bumped by a DEPLOY. So when a code change
   * alters the *shape* of a cached response, every existing key still holds the
   * OLD shape and keeps being served until its TTL lapses. Clients then read a
   * field that simply isn't there.
   *
   * Bumping this constant changes every key at once, so old-shape entries become
   * unreachable the moment the new build boots — no manual Redis flush, no
   * waiting out the TTL.
   *
   * >>> BUMP THIS whenever you add/rename/remove a field in any dropdown payload.
   */
  private readonly SHAPE_VERSION = 1;

  /** Safety-net TTL (seconds). Version bumps are the real invalidation. */
  private readonly DEFAULT_TTL = 600; // 10 minutes

  constructor(
    private readonly redis: RedisService,
    private readonly context: RequestContextService,
  ) { }

  /** The org schema for the current request (set by SetSchemaMiddleware). */
  private currentSchema(): string {
    return this.context.get<string>('schema') || 'public';
  }

  /** Deterministic serialization so `{a:1,b:2}` and `{b:2,a:1}` hash identically. */
  private stableStringify(value: unknown): string {
    if (value === undefined || value === null) return 'all';
    if (typeof value !== 'object') return String(value);
    if (Array.isArray(value)) {
      return `[${value.map((v) => this.stableStringify(v)).join(',')}]`;
    }
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys
      .map((k) => `${k}:${this.stableStringify((value as any)[k])}`)
      .join(',')}}`;
  }

  private paramsHash(params: unknown): string {
    if (params === undefined || params === null) return 'all';
    return crypto
      .createHash('sha1')
      .update(this.stableStringify(params))
      .digest('hex')
      .slice(0, 12);
  }

  private versionKey(schema: string, entity: string): string {
    return `${this.PREFIX}:ver:${schema}:${entity}`;
  }

  private async currentVersion(schema: string, entity: string): Promise<number> {
    const v = await this.redis.get<number>(this.versionKey(schema, entity));
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  }

  /**
   * Build the tenant-scoped, version-stamped cache key for an entity WITHOUT
   * doing the read/write.
   *
   * For callers that must manage their own get/set (e.g. very large paginated
   * list payloads that don't fit the getOrSet closure shape) but still need:
   *   - multi-tenant isolation (schema is part of the key), and
   *   - version-based invalidation (a bump makes old keys unreachable, so
   *     `invalidate(entity)` from ANY service reaches this cache too).
   */
  async buildKey(entity: string, params: unknown): Promise<string> {
    const schema = this.currentSchema();
    const version = await this.currentVersion(schema, entity);
    return this.cacheKey(schema, entity, version, params);
  }

  /**
   * The single place a dropdown cache key is composed. getOrSet() and buildKey()
   * MUST produce identical keys — if they drift, buildKey() callers would write
   * to one key and read from another and never hit the cache.
   */
  private cacheKey(
    schema: string,
    entity: string,
    version: number,
    params: unknown,
  ): string {
    return `${this.PREFIX}:s${this.SHAPE_VERSION}:${schema}:${entity}:v${version}:${this.paramsHash(
      params,
    )}`;
  }

  /**
   * Read-through cache. Returns the cached value if present, otherwise runs
   * `computeFn`, caches the result, and returns it.
   *
   * @param entity   logical dropdown name, e.g. 'department', 'branch'
   * @param params   any parameters that change the result (search, ids, …)
   * @param computeFn the original query to run on a cache miss
   * @param ttl      optional TTL override in seconds
   */
  async getOrSet<T>(
    entity: string,
    params: unknown,
    computeFn: () => Promise<T>,
    ttl: number = this.DEFAULT_TTL,
  ): Promise<T> {
    const schema = this.currentSchema();
    const version = await this.currentVersion(schema, entity);
    // Same composer as buildKey() — never inline this, the two must not drift.
    const key = this.cacheKey(schema, entity, version, params);


    const cached = await this.redis.get<T>(key);
    if (cached !== null && cached !== undefined) {
      return cached;
    }

    const value = await computeFn();

    // Never cache null/undefined — keeps a transient failure from being pinned.
    if (value !== null && value !== undefined) {
      await this.redis.set(key, value, ttl);
    }


    return value;
  }

  /**
   * Invalidate every cached variant of a dropdown for the current tenant by
   * bumping its version counter. Old keys expire on their own via TTL.
   * Safe to call even if Redis is down (no-op).
   */
  async invalidate(entity: string): Promise<void> {
    const schema = this.currentSchema();
    await this.redis.incr(this.versionKey(schema, entity));
  }

  /** Invalidate several dropdowns at once . */
  async invalidateMany(entities: string[]): Promise<void> {
    await Promise.all(entities.map((e) => this.invalidate(e)));
  }
}
