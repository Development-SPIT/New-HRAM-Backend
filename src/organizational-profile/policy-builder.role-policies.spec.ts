// The controller only needs these classes as DI tokens; mock them so Jest does not load cookies/crypto/mail-template code.
jest.mock('../auth/jwt-auth.guard', () => ({ JwtAuthGuard: class JwtAuthGuard {} }));
jest.mock('../auth/api-key.guard', () => ({ ApiKeyGuard: class ApiKeyGuard {} }));
jest.mock('./policy-builder.service', () => ({ PolicyBuilderService: class PolicyBuilderService {} }));

import { ForbiddenException } from '@nestjs/common';
import { PolicyBuilderController } from './policy-builder.controller';

const policies = (actions: Array<{ code: string; isAllowed: boolean }>) => ({
  modules: [{ name: 'Organization Setting', submodules: [{ name: 'Roles & Permission', actions }] }],
});

function make(mine: unknown) {
  const service = { getPoliciesByRole: jest.fn().mockResolvedValue(mine) } as any;
  const controller = new PolicyBuilderController(service, {} as any);
  return { controller, service };
}
const reqOf = (roleId: any) => ({ authContext: { roleId, organizationSchema: 'org_example' } }) as any;

describe('role-policies read access', () => {
  it('a user can read their own role without a lookup', async () => {
    const { controller, service } = make(undefined);
    await expect(controller.assertCanReadRolePolicy(reqOf(7), '7')).resolves.toBeUndefined();
    expect(service.getPoliciesByRole).not.toHaveBeenCalled();
  });

  it('Super Admin can read any role', async () => {
    const { controller } = make(undefined);
    await expect(controller.assertCanReadRolePolicy(reqOf(1), '9')).resolves.toBeUndefined();
  });

  it('another role needs Roles & Permission view/edit/add', async () => {
    const ok = make(policies([{ code: 'VIEW', isAllowed: true }]));
    await expect(ok.controller.assertCanReadRolePolicy(reqOf(7), '9')).resolves.toBeUndefined();
    const no = make(policies([{ code: 'VIEW', isAllowed: false }, { code: 'DELETE', isAllowed: true }]));
    await expect(no.controller.assertCanReadRolePolicy(reqOf(7), '9')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fails closed when the policy lookup throws', async () => {
    const service = { getPoliciesByRole: jest.fn().mockRejectedValue(new Error('x')) } as any;
    const controller = new PolicyBuilderController(service, {} as any);
    await expect(controller.assertCanReadRolePolicy(reqOf(7), '9')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('Change Password permission', () => {
  const change = { attrs: [{ attrKey: 'change_password' }] };
  function build(alreadyGranted: boolean) {
    const service = { upsertMultiplePoliciesNested: jest.fn().mockResolvedValue([]) } as any;
    const manager = { query: jest.fn().mockResolvedValue([{ ok: alreadyGranted }]) };
    return { controller: new PolicyBuilderController(service, { manager } as any), service };
  }

  it('the Super Admin can give it to another role', async () => {
    const { controller, service } = build(false);
    await controller.upsertMultiple({ roleId: 2, ...change } as any, reqOf(1));
    expect(service.upsertMultiplePoliciesNested).toHaveBeenCalled();
  });

  it('nobody else can give it, not even to their own role', async () => {
    const { controller, service } = build(false);
    await expect(controller.upsertMultiple({ roleId: 2, ...change } as any, reqOf(2))).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.upsertMultiplePoliciesNested).not.toHaveBeenCalled();
  });

  it('another editor can save a role that already has it, or remove it', async () => {
    const { controller, service } = build(true);
    await controller.upsertMultiple({ roleId: 2, ...change } as any, reqOf(5));
    await controller.upsertMultiple({ roleId: 2, attrs: [] } as any, reqOf(5));
    expect(service.upsertMultiplePoliciesNested).toHaveBeenCalledTimes(2);
  });
});
