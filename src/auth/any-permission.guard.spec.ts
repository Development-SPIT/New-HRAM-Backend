import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { PolicyBuilderService } from 'src/organizational-profile/policy-builder.service';
import { actionRule, PermissionRule, specialRule } from './any-permission';
import { AnyPermissionGuard } from './any-permission.guard';

const modules = [
  {
    name: 'Asset Operation',
    submodules: [{ name: 'Manage Renewals', actions: [{ code: 'ADD', isAllowed: true }, { code: 'EDIT', isAllowed: false }] }],
  },
];

function make(opts: { rules?: PermissionRule[] | undefined; auth?: any; special?: boolean; queryError?: boolean }) {
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue(opts.rules) } as unknown as Reflector;
  const policies = { getPoliciesByRole: jest.fn().mockResolvedValue({ modules }) } as unknown as PolicyBuilderService;
  const query = jest.fn(async () => {
    if (opts.queryError) throw new Error('db down');
    return [{ ok: !!opts.special }];
  });
  const ds = { query } as unknown as DataSource;
  const guard = new AnyPermissionGuard(reflector, policies, ds);
  const ctx = {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({ getRequest: () => ({ authContext: opts.auth }) }),
  } as unknown as ExecutionContext;
  return { guard, ctx, query, policies };
}
const auth = (roleId: any) => ({ roleId, organizationSchema: 'org_example' });

describe('AnyPermissionGuard', () => {
  it('does nothing for routes without the decorator', async () => {
    const { guard, ctx } = make({ rules: undefined, auth: auth(7) });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('allows a role that holds the special permission', async () => {
    const { guard, ctx, query } = make({ rules: [specialRule('Location Transfer', 'complete_transfer')], auth: auth(7), special: true });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('blocks a role without the special permission (403)', async () => {
    const { guard, ctx } = make({ rules: [specialRule('Location Transfer', 'complete_transfer')], auth: auth(7), special: false });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('Super Admin (role 1) always passes a special rule without a query', async () => {
    const { guard, ctx, query } = make({ rules: [specialRule('Manage Renewals', 'review_renewal')], auth: auth(1) });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(query).not.toHaveBeenCalled();
  });

  it('passes when ANY rule matches (action rule after a failing special rule)', async () => {
    const { guard, ctx } = make({
      rules: [specialRule('Subscriptions', 'mark_renewal'), actionRule('Asset Operation', 'ADD', 'Manage Renewals')],
      auth: auth(7),
      special: false,
    });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('blocks an action that is present but not allowed', async () => {
    const { guard, ctx } = make({ rules: [actionRule('Asset Operation', 'EDIT', 'Manage Renewals')], auth: auth(7) });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('is case-insensitive on names and codes', async () => {
    const { guard, ctx } = make({ rules: [actionRule('asset operation', 'add', 'manage renewals')], auth: auth(7) });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('401 when the session context is missing', async () => {
    const { guard, ctx } = make({ rules: [specialRule('X', 'y')], auth: undefined });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('403 when role or schema is invalid', async () => {
    const a = make({ rules: [specialRule('X', 'y')], auth: { roleId: null, organizationSchema: 'org_example' } });
    await expect(a.guard.canActivate(a.ctx)).rejects.toBeInstanceOf(ForbiddenException);
    const b = make({ rules: [specialRule('X', 'y')], auth: { roleId: 7, organizationSchema: 'public; drop' } });
    await expect(b.guard.canActivate(b.ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fails closed when the database check throws', async () => {
    const { guard, ctx } = make({ rules: [specialRule('X', 'y')], auth: auth(7), queryError: true });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an unsafe attribute key without querying', async () => {
    const { guard, ctx, query } = make({ rules: [specialRule('X', "a'; --")], auth: auth(7) });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });
});

import { SecurityLogger } from 'src/common/logging/security-logger';
describe('AnyPermissionGuard denial logging', () => {
  it('logs each denial once and keeps the same 403', async () => {
    const spy = jest.spyOn(SecurityLogger, 'log').mockReturnValue({});
    const a = { roleId: 7, organizationSchema: 'org_example', systemUserId: 5, organizationId: 9 };
    const { guard, ctx } = make({ rules: [specialRule('Location Transfer', 'complete_transfer')], auth: a, special: false });
    await expect(guard.canActivate(ctx)).rejects.toMatchObject({ message: 'You do not have permission' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.mock.calls[0][3] as any)).toMatchObject({ reason: 'no_matching_permission', required: 'special:Location Transfer:complete_transfer' });
    const e = make({ rules: [specialRule('Location Transfer', 'complete_transfer')], auth: a, queryError: true });
    await expect(e.guard.canActivate(e.ctx)).rejects.toBeInstanceOf(ForbiddenException);
    expect((spy.mock.calls[1][3] as any).reason).toBe('policy_lookup_error');
    spy.mockRestore();
  });
});
