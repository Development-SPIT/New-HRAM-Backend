import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SecurityLogger } from 'src/common/logging/security-logger';
import { PolicyBuilderService } from 'src/organizational-profile/policy-builder.service';
import {
  REQUIRED_PERMISSION,
  RequiredPermission,
} from './require-permission.decorator';

interface AuthContext {
  roleId: number | string | null;
  organizationSchema: string;
}

interface RolePermissions {
  modules?: Array<{
    name?: string;
    submodules?: Array<{
      name?: string;
      actions?: Array<{
        code?: string;
        isAllowed?: boolean;
      }>;
    }>;
  }>;
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly policyBuilderService: PolicyBuilderService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requirement = this.reflector.getAllAndOverride<RequiredPermission>(
      REQUIRED_PERMISSION,
      [context.getHandler(), context.getClass()],
    );
    if (!requirement) return true;

    const request = context.switchToHttp().getRequest();
    const authContext = request.authContext as AuthContext | undefined;
    if (!authContext) throw new UnauthorizedException();
    const deny = (reason: string) =>
      this.deny(request, authContext, requirement, reason);

    const schema = authContext.organizationSchema;
    const roleId = authContext.roleId;
    if (
      !/^org_[A-Za-z0-9_]+$/.test(schema || '') ||
      roleId === null ||
      roleId === undefined ||
      !Number.isFinite(Number(roleId))
    ) {
      throw deny('invalid_session_context');
    }

    try {
      const permissions = (await this.policyBuilderService.getPoliciesByRole(
        String(roleId),
        schema,
      )) as RolePermissions;
      const normalize = (value: unknown) => String(value ?? '').trim().toLowerCase();
      const module = permissions?.modules?.find(
        (entry) => normalize(entry.name) === normalize(requirement.module),
      );
      const allowed = module?.submodules?.some((submodule) =>
        (!requirement.submodule ||
          normalize(submodule.name) === normalize(requirement.submodule)) &&
        submodule.actions?.some(
          (entry) =>
            normalize(entry.code) === normalize(requirement.action) &&
            entry.isAllowed === true,
        ),
      );

      if (!allowed) throw deny('permission_not_granted');
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      // A failed policy lookup (e.g. database error) is logged separately from a normal denial.
      throw deny('policy_lookup_error');
    }
  }

  /** Logs the denial (no cookies, tokens or request data) and returns the same 403 as before. */
  private deny(
    request: any,
    authContext: AuthContext & { systemUserId?: unknown; organizationId?: unknown },
    requirement: RequiredPermission,
    reason: string,
  ): ForbiddenException {
    SecurityLogger.log('hrms-backend', 'ACCESS_DENIED_403', 'warn', {
      userId: authContext?.systemUserId as string | number | undefined,
      orgId: authContext?.organizationId as string | number | undefined,
      roleId: authContext?.roleId,
      ip: request?.ip,
      route: request?.originalUrl || request?.url,
      method: request?.method,
      status: 403,
      reason,
      required: [requirement?.module, requirement?.submodule, requirement?.action]
        .filter(Boolean)
        .join('/'),
    });
    return new ForbiddenException('You do not have permission');
  }
}
