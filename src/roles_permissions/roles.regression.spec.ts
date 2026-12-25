import 'reflect-metadata';
jest.mock('../common/mail/render-email', () => ({}));
process.env.COOKIES_ENCRYPTION ||= '0123456789abcdef0123456789abcdef';

const { PolicyBuilderService } = require('../organizational-profile/policy-builder.service');
const { PolicyBuilderController } = require('../organizational-profile/policy-builder.controller');
const { RolesPermissionsController } = require('./roles_permissions.controller');
const { RolesPermissionsService } = require('./roles_permissions.service');
const { REQUIRED_PERMISSION } = require('../auth/require-permission.decorator');

const statusOf = (e: any) => e?.getStatus?.() ?? e?.status;

describe('Roles & Permissions (NA-3885..3889)', () => {
  it('role list requires Roles & Permission VIEW (NA-3885)', () => {
    expect(Reflect.getMetadata(REQUIRED_PERMISSION, RolesPermissionsController.prototype.findAll)).toEqual({
      module: 'Organization Setting', action: 'VIEW', submodule: 'Roles & Permission',
    });
  });

  it('upsert-multiple refuses the Super Admin role and bad ids (NA-3889)', async () => {
    const ctrl = Object.assign(Object.create(PolicyBuilderController.prototype), {
      service: { upsertMultiplePoliciesNested: async () => 'saved' },
    });
    expect(statusOf(await ctrl.upsertMultiple({ roleId: 1, modules: [] }).catch((e: any) => e))).toBe(403);
    expect(statusOf(await ctrl.upsertMultiple({ modules: [] }).catch((e: any) => e))).toBe(400);
    expect(await ctrl.upsertMultiple({ roleId: 7, modules: [] }, {
      authContext: { roleId: 1, organizationSchema: 'org_example' },
    })).toBe('saved');
  });

  it('role-policies: bad roleId 400, unknown role 404 (NA-3888)', async () => {
    const ctrl = Object.assign(Object.create(PolicyBuilderController.prototype), {
      assertCanReadRolePolicy: async () => undefined,
      service: { getPoliciesByRole: async () => 'ok' },
    });
    expect(statusOf(await ctrl.getPoliciesByRole('abc', {} as any).catch((e: any) => e))).toBe(400);
    const svc = Object.assign(Object.create(PolicyBuilderService.prototype), {
      redisService: { get: async () => null, set: async () => undefined },
      rolesRepo: { findOne: async () => null },
    });
    expect(statusOf(await svc.getPoliciesByRole('987654321').catch((e: any) => e))).toBe(404);
  });

  it('created roles are always custom, whatever the client sends (NA-3886/3887)', async () => {
    let created: any;
    const svc = Object.assign(Object.create(RolesPermissionsService.prototype), {
      userRepo: { findOne: async () => ({ user_id: 1 }) },
      roleRepository: {
        createQueryBuilder: () => { const qb: any = { where: () => qb, andWhere: () => qb, getOne: async () => null }; return qb; },
        create: (x: any) => (created = x),
        save: async (x: any) => { throw new Error('stop'); },
      },
    });
    for (const role_type of ['system', undefined]) {
      created = undefined;
      await svc.createOrganizationRolesPermission({ roleName: 'Auditors', role_type }, 1).catch(() => undefined);
      expect(created?.role_type).toBe('custom');
    }
  });
});
