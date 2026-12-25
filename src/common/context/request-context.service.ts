import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';

/**
 * Request-scoped context (AsyncLocalStorage).
 *
 * The storage is a MODULE-LEVEL singleton on purpose. RequestContextService is
 * listed as a provider in several Nest modules, which gives each module its own
 * class instance. When the AsyncLocalStorage lived on the instance, the
 * middleware that opened the context (OrgContextMiddleware) and the code that
 * read it (DropdownCacheService, NotificationHelper, …) frequently held
 * DIFFERENT storages — `get('schema')` silently returned undefined and every
 * tenant fell back to the shared `public` cache namespace.
 *
 * With one shared storage, every instance — and the plain functions below,
 * usable without DI (guards, Redis key builder, DB search_path guard) — sees
 * the same per-request values.
 */
const storage = new AsyncLocalStorage<Map<string, any>>();

/** Runs `callback` inside a fresh request context. */
export function runWithRequestContext<T>(callback: () => T): T {
  return storage.run(new Map<string, any>(), callback);
}

/** True when the caller is executing inside an HTTP request context. */
export function hasRequestContext(): boolean {
  return storage.getStore() !== undefined;
}

export function getRequestContextValue<T = any>(key: string): T | undefined {
  return storage.getStore()?.get(key);
}

export function setRequestContextValue(key: string, value: any): void {
  const store = storage.getStore();
  if (store) store.set(key, value);
}

/** Tenant schema ("org_xxx") resolved for the current request, if any. */
export function currentTenantSchema(): string | undefined {
  return getRequestContextValue<string>('schema');
}

@Injectable()
export class RequestContextService {
  run(callback: () => void) {
    runWithRequestContext(callback);
  }

  set(key: string, value: any) {
    setRequestContextValue(key, value);
  }

  get<T>(key: string): T | undefined {
    return getRequestContextValue<T>(key);
  }
}
