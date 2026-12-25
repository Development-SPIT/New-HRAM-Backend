import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SecurityLogger } from 'src/common/logging/security-logger';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PolicyBuilderService } from 'src/organizational-profile/policy-builder.service';
import { SUPER_ADMIN_ROLE_ID } from 'src/common/session/special-permission';
import { PermissionRule, REQUIRED_ANY_PERMISSION } from './any-permission';

interface RolePermissions {
  modules?: Array<{
    name?: string;
    submodules?: Array<{
      name?: string;
      actions?: Array<{ code?: string; isAllowed?: boolean }>;
    }>;
  }>;
}

const SCHEMA_RE = /^org_[A-Za-z0-9_]+$/;
const ATTR_KEY_RE = /^[a-z_]+$/;
const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

/**
 * Global guard for @RequireAnyPermission(...). A route passes when the caller's
 * role holds ANY of the listed permissions. Role and schema come from the
 * verified session (request.authContext), never from cookies or the request body.
 * Fails closed on any error. Routes without @RequireAnyPermission are not touched.
 */
@Injectable()
export class AnyPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly policyBuilderService: PolicyBuilderService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rules = this.reflector.getAllAndOverride<PermissionRule[]>(REQUIRED_ANY_PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!rules || rules.length === 0) return true;

    const request = context.switchToHttp().getRequest();
    const auth = request.authContext as
      | { roleId: number | string | null; organizationSchema: string }
      | undefined;
    if (!auth) throw new UnauthorizedException();

    const schema = auth.organizationSchema;
    const roleId = auth.roleId;
    if (!SCHEMA_RE.test(schema || '') || roleId === null || roleId === undefined || !Number.isFinite(Number(roleId))) {
      throw this.deny(request, auth, rules, 'invalid_session_context');
    }

    try {
      let policies: RolePermissions | undefined;
      for (const rule of rules) {
        if (rule.kind === 'special') {
          if (await this.hasSpecial(schema, Number(roleId), rule.submodule, rule.attrKey)) return true;
        } else {
          policies ??= (await this.policyBuilderService.getPoliciesByRole(String(roleId), schema)) as RolePermissions;
          if (this.hasAction(policies, rule)) return true;
        }
      }
    } catch {
      // A failed policy lookup (e.g. database error) is logged separately from a normal denial.
      throw this.deny(request, auth, rules, 'policy_lookup_error');
    }
    throw this.deny(request, auth, rules, 'no_matching_permission');
  }

  /** Logs the denial (no cookies, tokens or request data) and returns the same 403 as before. */
  private deny(request: any, auth: any, rules: PermissionRule[], reason: string): ForbiddenException {
    SecurityLogger.log('hrms-backend', 'ACCESS_DENIED_403', 'warn', {
      userId: auth?.systemUserId,
      orgId: auth?.organizationId,
      roleId: auth?.roleId,
      ip: request?.ip,
      route: request?.originalUrl || request?.url,
      method: request?.method,
      status: 403,
      reason,
      required: rules
        .map((r: any) =>
          r.kind === 'special'
            ? `special:${r.submodule}:${r.attrKey}`
            : [r.module, r.submodule, r.action].filter(Boolean).join('/'),
        )
        .join(' | '),
    });
    return new ForbiddenException('You do not have permission');
  }

  private hasAction(
    policies: RolePermissions | undefined,
    rule: { module: string; action: string; submodule?: string },
  ): boolean {
    const module = policies?.modules?.find((m) => norm(m.name) === norm(rule.module));
    return !!module?.submodules?.some(
      (s) =>
        (!rule.submodule || norm(s.name) === norm(rule.submodule)) &&
        s.actions?.some((a) => norm(a.code) === norm(rule.action) && a.isAllowed === true),
    );
  }

  private async hasSpecial(schema: string, roleId: number, submodule: string, attrKey: string): Promise<boolean> {
    if (roleId === SUPER_ADMIN_ROLE_ID) return true;
    if (!ATTR_KEY_RE.test(attrKey)) return false;
    const rows = await this.dataSource.query(
      `SELECT EXISTS (
         SELECT 1
           FROM "${schema}".policy_attributes pa
           JOIN "${schema}".special_permissions_master spm ON spm.id = pa.special_permission_master_id
           JOIN "${schema}".submodules s ON s.id = spm.submodule_id
          WHERE pa.role_id = $1
            AND lower(s.submodule_name) = lower($2)
            AND spm.attr_key = $3
       ) AS ok`,
      [roleId, submodule, attrKey],
    );
    return rows?.[0]?.ok === true;
  }
}
