import {
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PolicyBuilderService } from 'src/organizational-profile/policy-builder.service';
import { PermissionGuard } from './permission.guard';
import { RequiredPermission } from './require-permission.decorator';

describe('PermissionGuard', () => {
  const requirement: RequiredPermission = {
    module: 'Help & Support',
    submodule: 'Send Message',
    action: 'ADD',
  };

  const createGuard = (modules: unknown[]) => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(requirement),
    } as unknown as Reflector;
    const policyBuilderService = {
      getPoliciesByRole: jest.fn().mockResolvedValue({ modules }),
    } as unknown as PolicyBuilderService;
    const guard = new PermissionGuard(reflector, policyBuilderService);
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({
          authContext: { roleId: 7, organizationSchema: 'org_example' },
        }),
      }),
    } as unknown as ExecutionContext;

    return { guard, context };
  };

  it('allows ADD when granted on the required submodule', async () => {
    const { guard, context } = createGuard([
      {
        name: 'Help & Support',
        submodules: [
          {
            name: 'Send Message',
            actions: [{ code: 'ADD', isAllowed: true }],
          },
        ],
      },
    ]);

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('denies ADD when granted only on a different submodule', async () => {
    const { guard, context } = createGuard([
      {
        name: 'Help & Support',
        submodules: [
          {
            name: 'Support Tickets',
            actions: [{ code: 'ADD', isAllowed: true }],
          },
        ],
      },
    ]);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('denies ADD when the required submodule only grants VIEW', async () => {
    const { guard, context } = createGuard([
      {
        name: 'Help & Support',
        submodules: [
          {
            name: 'Send Message',
            actions: [{ code: 'VIEW', isAllowed: true }],
          },
        ],
      },
    ]);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

import { SecurityLogger } from 'src/common/logging/security-logger';
describe('PermissionGuard denial logging', () => {
  it('logs ACCESS_DENIED_403 without cookies/tokens and still throws the same 403', async () => {
    const spy = jest.spyOn(SecurityLogger, 'log').mockReturnValue({});
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue({ module: 'M', submodule: 'S', action: 'ADD' }) } as any;
    const policy = { getPoliciesByRole: jest.fn().mockResolvedValue({ modules: [] }) } as any;
    const guard = new PermissionGuard(reflector, policy);
    const req = { ip: '1.2.3.4', originalUrl: '/x?token=abc', method: 'POST', cookies: { a: 'secret' }, authContext: { roleId: 7, organizationSchema: 'org_e', systemUserId: 5, organizationId: 9 } };
    const ctx = { getHandler: jest.fn(), getClass: jest.fn(), switchToHttp: () => ({ getRequest: () => req }) } as any;
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({ message: 'You do not have permission' });
    expect(spy).toHaveBeenCalledTimes(1);
    const d = spy.mock.calls[0][3] as any;
    expect(spy.mock.calls[0][1]).toBe('ACCESS_DENIED_403');
    expect(d).toMatchObject({ reason: 'permission_not_granted', userId: 5, orgId: 9, roleId: 7, status: 403, required: 'M/S/ADD' });
    expect(JSON.stringify(d)).not.toContain('secret');
    policy.getPoliciesByRole.mockRejectedValue(new Error('db down'));
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({ message: 'You do not have permission' });
    expect((spy.mock.calls[1][3] as any).reason).toBe('policy_lookup_error');
    spy.mockRestore();
  });
});
