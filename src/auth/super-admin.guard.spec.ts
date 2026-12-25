import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { SuperAdminGuard } from './super-admin.guard';

const ctxOf = (authContext: any) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ authContext }) }) }) as any;
const base = { sessionId: 's', systemUserId: 1, tenantUserId: 1, branchAccess: [], organizationSchema: 'org_abc' };

describe('SuperAdminGuard', () => {
  const guard = new SuperAdminGuard();
  it('allows role 1', () => {
    expect(guard.canActivate(ctxOf({ ...base, roleId: 1 }))).toBe(true);
  });
  it('blocks other roles', () => {
    expect(() => guard.canActivate(ctxOf({ ...base, roleId: 2 }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctxOf({ ...base, roleId: null }))).toThrow(ForbiddenException);
  });
  it('blocks when session context is missing', () => {
    expect(() => guard.canActivate(ctxOf(undefined))).toThrow(UnauthorizedException);
  });
});
