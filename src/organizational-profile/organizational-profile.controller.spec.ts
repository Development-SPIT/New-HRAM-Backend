import 'reflect-metadata';

// Users API regressions (NA-3913..NA-3922): request validation and permissions.
jest.mock('../common/mail/render-email', () => ({}));
process.env.COOKIES_ENCRYPTION ||= '0123456789abcdef0123456789abcdef';

const {
  OrganizationalProfileController,
} = require('./organizational-profile.controller');
const {
  REQUIRED_PERMISSION,
} = require('../auth/require-permission.decorator');

const statusOf = (e: any) => e?.getStatus?.() ?? e?.status;
const fakeRes = () => {
  const r: any = {
    status(c: number) {
      r.code = c;
      return r;
    },
    json(b: any) {
      r.body = b;
      return r;
    },
  };
  return r;
};

describe('OrganizationalProfileController user endpoints', () => {
  const ctrl: any = Object.create(OrganizationalProfileController.prototype);

  it('insert-new-user with an empty body is 400, not 409 (NA-3913)', async () => {
    const err = await ctrl
      .createNewUser({}, { cookies: {} })
      .catch((e: any) => e);
    expect(statusOf(err)).toBe(400);
    expect(err.message).toContain('users_business_email is required');
  });

  it('insert-new-user rejects malformed fields with 400 (NA-3914/3915)', async () => {
    const err = await ctrl
      .createNewUser(
        { first_name: '', users_business_email: 'bad', branch_access: 'x' },
        { cookies: {} },
      )
      .catch((e: any) => e);
    expect(statusOf(err)).toBe(400);
  });

  it('insert-new-user without a password needs an invitation', async () => {
    const user = { first_name: 'A', users_business_email: 'a@b.co' };
    const err = await ctrl.createNewUser(user, { cookies: {} }).catch((e: any) => e);
    expect(statusOf(err)).toBe(400);
    expect(err.message).toContain('password is required');
    const invited = await ctrl
      .createNewUser({ ...user, invite_user: true }, { cookies: {} })
      .catch((e: any) => e);
    expect(invited.message).not.toContain('password');
  });

  it('wrong ids and names are 400, not 500', async () => {
    const { encrypt } = require('../common/encryption_decryption/crypto-utils');
    const req = { cookies: { organization_id: encrypt('1') } };
    const calls = [
      () => ctrl.getOrgBranchById('abc', { cookies: {} }),
      () => ctrl.deleteOrgBranch({}, req, fakeRes()),
      () => ctrl.deleteOrgBranch({ branch_id: ['x'] }, req, fakeRes()),
      () => ctrl.deleteOrgBranch({ branch_id: [] }, req, fakeRes()),
      () =>
        ctrl.editDepartment.call({ departmentService: {} }, 'abc', {}),
      () => ctrl.setDesignationsValues({ newDesignationNames: 'text' }),
      () => ctrl.setDesignationsValues({ newDesignationNames: ['a'], departmentId: 'x' }),
    ];
    for (const call of calls) {
      const err = await call().catch((e: any) => e);
      expect(statusOf(err)).toBe(400);
    }
  });

  it('update-user-management-data rejects a bad userId with 400 (NA-3916)', async () => {
    const res = fakeRes();
    await ctrl.updateUserManagementData(
      { userId: 'abc', first_name: 'a' },
      { cookies: {} },
      res,
    );
    expect(res.code).toBe(400);
  });

  it('delete-user-management-data rejects a missing organisation cookie with 400', async () => {
    const err = await ctrl
      .deleteUserManagementData({}, { cookies: {} }, fakeRes())
      .catch((e: any) => e);
    expect(statusOf(err)).toBe(400);
  });

  it('get-all-orgnization-users requires Organization Setting > User > VIEW (NA-3922)', () => {
    const meta = Reflect.getMetadata(
      REQUIRED_PERMISSION,
      ctrl.getOrganizationUsers,
    );
    expect(meta).toEqual({
      module: 'Organization Setting',
      action: 'VIEW',
      submodule: 'User',
    });
  });
});

describe('OrganizationalProfileController editDesignation (NA-3878)', () => {
  const ctrl: any = Object.create(OrganizationalProfileController.prototype);

  it('keeps "Designation name already in use" instead of a generic message', async () => {
    const { BadRequestException } = require('@nestjs/common');
    ctrl.designationService = {
      editDesignation: async () => {
        throw new BadRequestException('Designation name already in use');
      },
    };
    const err = await ctrl
      .editDesignation(1, 'Dup', '', 2)
      .catch((e: any) => e);
    expect(err.message).toBe('Designation name already in use');
  });

  it('still maps unexpected errors to the generic message', async () => {
    ctrl.designationService = {
      editDesignation: async () => {
        throw new Error('boom');
      },
    };
    const err = await ctrl.editDesignation(1, 'x', '', 2).catch((e: any) => e);
    expect(err.message).toBe('Failed to edit designation.');
  });
});
