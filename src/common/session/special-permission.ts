import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { EntityManager } from 'typeorm';

/**
 * Minimal server-side check for the "special permissions" (Users ▸ Reset
 * Password, Users ▸ Logout of All Sessions, …) that until now were enforced
 * only by hiding buttons in the UI.
 *
 * Uses `request.authContext` populated by JwtAuthGuard (tenant schema + role
 * loaded from the DB, never from cookies) and the tenant's own
 * policy_attributes ⨝ special_permissions_master rows.
 *
 * The system Super Admin role (role_id 1) is always allowed — it is not
 * editable and every tenant is created with it.
 */

const SCHEMA_RE = /^org_[A-Za-z0-9_]+$/;
export const SUPER_ADMIN_ROLE_ID = 1;

export interface AuthContext {
  sessionId: string;
  systemUserId: number;
  tenantUserId: number;
  roleId: number | null;
  branchAccess: number[];
  organizationSchema: string; // "org_xxx"
  organizationId?: number;
}

export function requireAuthContext(req: Request): AuthContext {
  const ctx = (req as any).authContext as AuthContext | undefined;
  if (!ctx || !SCHEMA_RE.test(ctx.organizationSchema)) {
    throw new UnauthorizedException('Session context missing');
  }
  return ctx;
}

export async function roleHasSpecialPermission(
  manager: EntityManager,
  schema: string,
  roleId: number | null,
  attrKey: string,
): Promise<boolean> {
  if (!roleId) return false;
  if (roleId === SUPER_ADMIN_ROLE_ID) return true;
  if (!SCHEMA_RE.test(schema) || !/^[a-z_]+$/.test(attrKey)) return false;
  const rows = await manager.query(
    `SELECT EXISTS (
       SELECT 1
         FROM "${schema}".policy_attributes pa
         JOIN "${schema}".special_permissions_master spm
           ON spm.id = pa.special_permission_master_id
        WHERE pa.role_id = $1
          AND spm.attr_key = $2
     ) AS ok`,
    [roleId, attrKey],
  );
  return rows?.[0]?.ok === true;
}

/** Throws 403 unless the caller's role holds `attrKey`. */
export async function assertSpecialPermission(
  manager: EntityManager,
  req: Request,
  attrKey: string,
  message = 'You do not have permission to perform this action.',
): Promise<AuthContext> {
  const ctx = requireAuthContext(req);
  const ok = await roleHasSpecialPermission(manager, ctx.organizationSchema, ctx.roleId, attrKey);
  if (!ok) throw new ForbiddenException(message);
  return ctx;
}

/**
 * Resolves a tenant user id (organisation `users.user_id`) to its public
 * account id — only inside the caller's own tenant schema, so an id from
 * another tenant simply does not exist here.
 */
export async function resolveTenantUserAccount(
  manager: EntityManager,
  schema: string,
  tenantUserId: number,
): Promise<number | null> {
  if (!SCHEMA_RE.test(schema) || !Number.isFinite(Number(tenantUserId))) return null;
  const rows = await manager.query(
    `SELECT register_user_login_id
       FROM "${schema}".users
      WHERE user_id = $1
        AND COALESCE(is_deleted, 0) = 0
      LIMIT 1`,
    [Number(tenantUserId)],
  );
  const id = rows?.[0]?.register_user_login_id;
  return id === undefined || id === null ? null : Number(id);
}
