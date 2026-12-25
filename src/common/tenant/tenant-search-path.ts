import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  currentTenantSchema,
  getRequestContextValue,
  hasRequestContext,
  setRequestContextValue,
} from '../context/request-context.service';

/**
 * Request-scoped Postgres search_path.
 *
 * THE BUG: tenancy is implemented with `SET search_path TO org_x` — issued by
 * SetSchemaMiddleware (and by several services) through `dataSource.query()`.
 * That statement runs on ONE pooled connection, which is then returned to the
 * pool; the request's following queries borrow whichever connection is free.
 * With two tenants active at the same time a query of tenant A can run on a
 * connection last set to tenant B and read or write B's rows.
 *
 * THE FIX: remember the requested search_path in the request context instead of
 * trusting the connection, and re-apply it every time a connection is handed
 * out while that request is running:
 *
 *   - Any `SET search_path …` executed inside a request is intercepted and
 *     recorded in the AsyncLocalStorage context (the statement still runs, so
 *     behaviour for the code that issued it is unchanged).
 *   - When TypeORM obtains a pooled connection inside a request, the recorded
 *     path (or `org_<schema>`, or `public`) is applied first if that
 *     connection currently has a different one.
 *
 * Outside a request (cron jobs, bootstrap) nothing changes.
 *
 * Kill switch: TENANT_SEARCH_PATH_GUARD=off.
 */

const IDENT = /^"?[A-Za-z_][A-Za-z0-9_$]*"?$/;
const SET_SEARCH_PATH = /^\s*set\s+(?:session\s+)?search_path\s*(?:to|=)\s*(.+?)\s*;?\s*$/i;

/** Validates and normalises a search_path value. Returns null when unsafe. */
export function normaliseSearchPath(value: string): string | null {
  if (!value) return null;
  const parts = value
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length || parts.length > 8) return null;
  if (!parts.every((p) => IDENT.test(p) || /^'[A-Za-z0-9_$]+'$/.test(p))) return null;
  return parts.join(', ');
}

/** Pure — exported for unit tests. Returns the path a SET statement asks for. */
export function parseSetSearchPath(sql: unknown): string | null {
  if (typeof sql !== 'string' || sql.length > 500) return null;
  const m = SET_SEARCH_PATH.exec(sql);
  return m ? normaliseSearchPath(m[1]) : null;
}

/** The search_path the current request expects. */
export function desiredSearchPath(): string {
  const explicit = getRequestContextValue<string>('search_path');
  if (explicit) return explicit;
  const schema = currentTenantSchema();
  if (schema && IDENT.test(schema)) return `${schema}, public`;
  return 'public';
}

const WRAPPED = Symbol('tenantSearchPathWrapped');
const CURRENT = Symbol('tenantSearchPathCurrent');

function wrapClient(client: any): void {
  if (!client || client[WRAPPED] || typeof client.query !== 'function') return;
  client[WRAPPED] = true;
  const originalQuery = client.query;
  client.__rawQuery = originalQuery;

  client.query = function (...args: any[]) {
    const text = typeof args[0] === 'string' ? args[0] : args[0]?.text;
    const requested = parseSetSearchPath(text);
    if (requested) {
      client[CURRENT] = requested;
      if (hasRequestContext()) {
        setRequestContextValue('search_path', requested);
        const firstOrg = requested
          .split(',')
          .map((s) => s.trim().replace(/"/g, ''))
          .find((s) => s.startsWith('org_'));
        if (firstOrg) setRequestContextValue('schema', firstOrg);
      }
    } else if (
      typeof text === 'string' &&
      /^\s*(reset\s+search_path|discard\s+all|rollback|abort)\b/i.test(text)
    ) {
      // A rolled-back transaction may have undone a SET issued inside it —
      // the connection's real path is unknown, so re-apply on next use.
      client[CURRENT] = undefined;
    }
    return originalQuery.apply(this, args);
  };
}

let guardActive = false;

/** True once the guard has been installed on the DataSource. */
export function isTenantSearchPathGuardActive(): boolean {
  return guardActive;
}

export function installTenantSearchPathGuard(dataSource: DataSource, logger?: Logger): boolean {
  if ((process.env.TENANT_SEARCH_PATH_GUARD || '').toLowerCase() === 'off') {
    logger?.warn('TENANT_SEARCH_PATH_GUARD=off — request-scoped search_path disabled');
    return false;
  }
  const driver: any = dataSource?.driver;
  if (!driver || typeof driver.obtainMasterConnection !== 'function') return false;
  if (driver[WRAPPED]) return (guardActive = true);
  driver[WRAPPED] = true;

  const obtainMaster = driver.obtainMasterConnection.bind(driver);
  driver.obtainMasterConnection = async (...args: any[]) => {
    const result = await obtainMaster(...args);
    const client = Array.isArray(result) ? result[0] : undefined;
    if (client) {
      wrapClient(client);
      if (hasRequestContext()) {
        const desired = desiredSearchPath();
        if (client[CURRENT] !== desired) {
          await client.__rawQuery.call(client, `SET search_path TO ${desired}`);
          client[CURRENT] = desired;
        }
      }
    }
    return result;
  };

  if (typeof driver.obtainSlaveConnection === 'function') {
    const obtainSlave = driver.obtainSlaveConnection.bind(driver);
    driver.obtainSlaveConnection = async (...args: any[]) => {
      // Without replication TypeORM returns the master connection here, which
      // the patched obtainMasterConnection has already prepared.
      const result = await obtainSlave(...args);
      const client = Array.isArray(result) ? result[0] : undefined;
      if (client && !client[WRAPPED]) {
        wrapClient(client);
        if (hasRequestContext()) {
          const desired = desiredSearchPath();
          await client.__rawQuery.call(client, `SET search_path TO ${desired}`);
          client[CURRENT] = desired;
        }
      }
      return result;
    };
  }

  guardActive = true;
  logger?.log('Request-scoped tenant search_path guard installed');
  return true;
}

@Injectable()
export class TenantSearchPathService implements OnApplicationBootstrap {
  private readonly logger = new Logger('TenantSearchPath');

  constructor(private readonly dataSource: DataSource) {}

  onApplicationBootstrap() {
    installTenantSearchPathGuard(this.dataSource, this.logger);
  }
}
