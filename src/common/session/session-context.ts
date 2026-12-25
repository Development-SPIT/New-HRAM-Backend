import { EntityManager } from 'typeorm';

/**
 * Server-side tenant user context for a session — role, tenant user id and
 * branch scope, read from the tenant schema (never from cookies).
 *
 * Cached in-process per session for a few seconds: JwtAuthGuard runs on almost
 * every request, and a role or branch change by an admin is still picked up
 * within TENANT_CONTEXT_TTL_MS (default 15 s) instead of at the next login.
 */

export interface TenantUserContext {
  tenantUserId: number;
  roleId: number | null;
  branchAccess: number[];
  roleName?: string | null;
  isCompulsary?: boolean;
}

const SCHEMA_NAME_RE = /^[A-Za-z0-9_]+$/;
const TTL_MS = Number(process.env.TENANT_CONTEXT_TTL_MS) > 0 ? Number(process.env.TENANT_CONTEXT_TTL_MS) : 15_000;
const MAX_ENTRIES = 5_000;

const cache = new Map<string, { at: number; value: TenantUserContext }>();

export function invalidateTenantUserContext(sessionId?: string | null): void {
  if (sessionId) cache.delete(sessionId);
}

export function invalidateAllTenantUserContexts(): void {
  cache.clear();
}

const toNumberArray = (value: any): number[] => {
  if (Array.isArray(value)) return value.map(Number).filter(Number.isFinite);
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
    } catch {
      return [];
    }
  }
  return [];
};

/**
 * @param schemaName organisation schema WITHOUT the `org_` prefix (as stored in
 *                   the token / register_organization).
 */
export async function loadTenantUserContext(
  manager: EntityManager,
  sessionId: string,
  systemUserId: number,
  schemaName: string,
): Promise<TenantUserContext | null> {
  if (!SCHEMA_NAME_RE.test(schemaName || '')) return null;

  const key = sessionId;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;

  const schema = `"org_${schemaName}"`;
  const rows = await manager.query(
    `SELECT u.user_id, u.role_id, u.branch_access, r.role_name, r.is_compulsary
       FROM ${schema}.users u
       LEFT JOIN ${schema}.organization_roles r ON r.role_id = u.role_id
      WHERE u.register_user_login_id = $1
        AND u.is_active = 1
        AND COALESCE(u.is_deleted, 0) = 0
      LIMIT 1`,
    [systemUserId],
  );
  if (!rows?.length) {
    cache.delete(key);
    return null;
  }

  const value: TenantUserContext = {
    tenantUserId: Number(rows[0].user_id),
    roleId: rows[0].role_id !== null && rows[0].role_id !== undefined ? Number(rows[0].role_id) : null,
    branchAccess: toNumberArray(rows[0].branch_access),
    roleName: rows[0].role_name ?? null,
    isCompulsary: rows[0].is_compulsary === true,
  };

  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
  return value;
}

// ---------------------------------------------------------------------------
// Per-session refresh-token hashes (stored in sessions.refresh_token)
//   "<current>"                       — after login
//   "<current>|<previous>|<rotatedAt>" — after a rotation (grace window)
// Anything else (NULL, a raw token, a bcrypt hash) is treated as legacy.
// ---------------------------------------------------------------------------

export interface RefreshHashes {
  current?: string;
  previous?: string;
  rotatedAt?: number;
}

export function parseRefreshHashes(value?: string | null): RefreshHashes {
  if (!value || !value.startsWith('sha256:')) return {};
  const [current, previous, rotatedAt] = value.split('|');
  return {
    current,
    previous: previous && previous.startsWith('sha256:') ? previous : undefined,
    rotatedAt: rotatedAt ? Number(rotatedAt) : undefined,
  };
}

export function serialiseRefreshHashes(h: RefreshHashes): string {
  if (!h.current) return null as any;
  return [h.current, h.previous ?? '', h.rotatedAt ?? ''].join('|').replace(/\|+$/, '');
}
