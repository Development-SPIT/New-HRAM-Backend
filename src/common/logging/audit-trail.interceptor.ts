import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { SecurityLogger, SecurityEventType } from './security-logger';

/**
 * Activity trail for role changes, user changes and data exports.
 *
 * It only WATCHES: it never changes a request, a response or an error. After the
 * response is sent, a successful call (status below 400) writes one JSON log line.
 * It never logs the request body, cookies, headers or the response data.
 *
 * Which routes count is decided here by route name, so no controller needs editing.
 * To audit a new route, add its last path part (or a pattern) below.
 */
interface AuditRule {
  event: SecurityEventType;
  action: string;
  test: (path: string, method: string) => boolean;
}

const endsWith = (suffix: string) => (path: string) => path.toLowerCase().endsWith(suffix);

export const AUDIT_RULES: AuditRule[] = [
  // Roles and permissions
  { event: 'ROLE_CHANGED', action: 'role_permissions_saved', test: endsWith('/roles-permissions/insert_organization_role_permission') },
  { event: 'ROLE_CHANGED', action: 'role_permissions_deleted', test: endsWith('/roles-permissions/delete-role-permissions') },
  { event: 'ROLE_CHANGED', action: 'role_policies_saved', test: endsWith('/policy-builder/upsert-multiple') },
  // Users
  { event: 'USER_CHANGED', action: 'user_created', test: endsWith('/organizational-profile/insert-new-user') },
  { event: 'USER_CHANGED', action: 'user_reinvited', test: endsWith('/organizational-profile/reinvite-user') },
  { event: 'USER_CHANGED', action: 'user_updated', test: endsWith('/organizational-profile/update-user-management-data') },
  { event: 'USER_CHANGED', action: 'users_activated', test: endsWith('/organizational-profile/activate-users') },
  { event: 'USER_CHANGED', action: 'users_deactivated', test: endsWith('/organizational-profile/deactivate-users') },
  { event: 'USER_CHANGED', action: 'user_deleted', test: endsWith('/organizational-profile/delete-user-management-data') },
  { event: 'USER_CHANGED', action: 'user_password_changed_by_admin', test: endsWith('/organizational-profile/change-user-password-by-admin') },
  { event: 'USER_CHANGED', action: 'users_bulk_imported', test: endsWith('/organizational-profile/bulk-excle-import-user') },
  // Exports: any route whose last part starts with "export", or print-pdf. Templates are not exports.
  {
    event: 'DATA_EXPORTED',
    action: 'data_exported',
    test: (path) => {
      const last = path.split('/').filter(Boolean).pop() ?? '';
      if (/template/i.test(last)) return false;
      return /^export/i.test(last) || /^print-pdf$/i.test(last);
    },
  },
];

export function matchAuditRule(path: string, method: string): AuditRule | undefined {
  return AUDIT_RULES.find((r) => r.test(path, method));
}

@Injectable()
export class AuditTrailInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    try {
      if (context.getType() === 'http') {
        const http = context.switchToHttp();
        const req: any = http.getRequest();
        const res: any = http.getResponse();
        const method = String(req?.method || '').toUpperCase();
        const path = String(req?.originalUrl || req?.url || '').split('?')[0];
        const rule = method === 'OPTIONS' ? undefined : matchAuditRule(path, method);
        if (rule && res && typeof res.once === 'function') {
          res.once('finish', () => {
            try {
              if (res.statusCode >= 400) return;
              const auth = req.authContext ?? {};
              SecurityLogger.log('hrms-backend', rule.event, 'info', {
                action: rule.action,
                userId: auth.systemUserId,
                orgId: auth.organizationId,
                roleId: auth.roleId,
                ip: req.ip,
                route: path,
                method,
                status: res.statusCode,
              });
            } catch {
              /* logging must never affect the request */
            }
          });
        }
      }
    } catch {
      /* logging must never affect the request */
    }
    return next.handle();
  }
}
