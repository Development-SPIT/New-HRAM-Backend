import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { requireAuthContext, SUPER_ADMIN_ROLE_ID } from 'src/common/session/special-permission';
import { SecurityLogger } from 'src/common/logging/security-logger';

/**
 * For system actions that have no business permission (manual cron triggers).
 * Only the built-in Super Admin role (role_id 1) may call them.
 * The role comes from the verified session context (loaded from the DB), never from cookies.
 */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const ctx = requireAuthContext(req);
    if (Number(ctx.roleId) !== SUPER_ADMIN_ROLE_ID) {
      SecurityLogger.log('hrms-backend', 'ACCESS_DENIED_403', 'warn', {
        userId: ctx.systemUserId,
        orgId: ctx.organizationId,
        ip: req?.ip,
        route: req?.originalUrl || req?.url,
        method: req?.method,
        status: 403,
        reason: 'super_admin_required',
      });
      throw new ForbiddenException('You do not have permission');
    }
    return true;
  }
}
