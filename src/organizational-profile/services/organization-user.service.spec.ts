import 'reflect-metadata';

// Users API regressions (NA-3913..NA-3925). Collaborators are stubbed; the real
// OrganizationUserService methods run.
jest.mock('../../common/mail/render-email', () => ({}));
process.env.COOKIES_ENCRYPTION ||= '0123456789abcdef0123456789abcdef';

const { OrganizationUserService } = require('./organization-user.service');
const { RestrictionUtil } = require('../../common/restriction/restriction-util');

const mk = (over: any) =>
  Object.assign(Object.create(OrganizationUserService.prototype), over);
const statusOf = (e: any) => e?.getStatus?.() ?? e?.status;

describe('OrganizationUserService user management', () => {
  const ORIGINAL_FLAG = process.env.ENABLE_FEATURE_RESTRICTION;
  const originalCheck = RestrictionUtil.checkRestrictionAndLimitation;

  afterEach(() => {
    if (ORIGINAL_FLAG === undefined) delete process.env.ENABLE_FEATURE_RESTRICTION;
    else process.env.ENABLE_FEATURE_RESTRICTION = ORIGINAL_FLAG;
    RestrictionUtil.checkRestrictionAndLimitation = originalCheck;
  });

  it('createNewUser refuses role_id 1 with 403 (NA-3921)', async () => {
    const svc = mk({ requestContext: { get: () => 'org_test' } });
    await expect(
      svc.createNewUser(
        { role_id: 1, first_name: 'a', users_business_email: 'a@b.co' },
        1,
        1,
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('createNewUser returns 403 when the billing limit is 0 (NA-3925)', async () => {
    process.env.ENABLE_FEATURE_RESTRICTION = 'true';
    RestrictionUtil.checkRestrictionAndLimitation = async () => ({
      assetRestriction: {},
      billingRestriction: { value: 0 },
    });
    const svc = mk({
      requestContext: { get: () => 'org_test' },
      getUserByPublicID: async () => 1,
      dataSource: { query: async () => [{ count: '3' }] },
    });
    await expect(
      svc.createNewUser({ first_name: 'a', users_business_email: 'a@b.co' }, 1, 1),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('createNewUser does not hit the limit while seats remain (NA-3925)', async () => {
    process.env.ENABLE_FEATURE_RESTRICTION = 'true';
    RestrictionUtil.checkRestrictionAndLimitation = async () => ({
      assetRestriction: {},
      billingRestriction: { value: 5 },
    });
    const svc = mk({
      requestContext: { get: () => 'org_test' },
      getUserByPublicID: async () => 1,
      dataSource: { query: async () => [{ count: '3' }] },
    });
    await expect(
      svc.createNewUser({ first_name: 'a', users_business_email: 'a@b.co' }, 1, 1),
    ).rejects.not.toMatchObject({ status: 403 });
  });

  it('deleting an already deleted user reports it as failed (NA-3924)', async () => {
    // keep the billing usage call out of this test
    process.env.ENABLE_FEATURE_RESTRICTION = 'false';
    const user: any = { user_id: 9, role_id: 4, is_deleted: 0, first_name: 'Q' };
    const svc = mk({
      userRepository: {
        findOne: async () => user,
        save: async (u: any) => u,
        count: async () => 0,
      },
      redisService: { delByPattern: async () => undefined },
      dataSource: {
        getRepository: () => ({ findOne: async () => null, save: async () => 0 }),
      },
      organizationService: { recordMetric: async () => undefined },
      dropdownCache: { invalidate: async () => undefined },
    });
    const first = await svc.deleteUserManagementData([9], 1);
    const second = await svc.deleteUserManagementData([9], 1);
    expect(first.data.totalDeleted).toBe(1);
    expect(second.data.totalDeleted).toBe(0);
    expect(second.data.totalFailed).toBe(1);
  });

  it('updateUserManagementData refuses promotion to role_id 1 (NA-3921)', async () => {
    const svc = mk({
      userRepository: {
        findOne: async () => ({ user_id: 5, role_id: 2, userLogintable: {} }),
      },
    });
    const err = await svc
      .updateUserManagementData({ userId: 5, first_name: 'a', role_id: 1 }, 1, 1)
      .catch((e: any) => e);
    expect(statusOf(err)).toBe(403);
  });

  it('updateUserManagementData lets an existing Super Admin keep role 1', async () => {
    const svc = mk({
      userRepository: {
        findOne: async () => ({ user_id: 5, role_id: 1, userLogintable: null }),
      },
    });
    const err = await svc
      .updateUserManagementData({ userId: 5, first_name: 'a', role_id: 1 }, 1, 1)
      .catch((e: any) => e);
    expect(statusOf(err)).not.toBe(403);
  });

  describe('Super Admin account', () => {
    const update = (caller: number, payload: any) =>
      mk({
        userRepository: { findOne: async () => ({ user_id: 1, role_id: 1 }) },
      }).updateUserManagementData({ userId: 1, first_name: 'a', ...payload }, 1, caller);

    it('can only be edited by the Super Admin', async () => {
      await expect(update(2, { users_business_email: 'x@y.co' })).rejects.toMatchObject({
        status: 403,
        message: 'Only the Super Admin can edit this user',
      });
    });

    it('keeps its role', async () => {
      await expect(update(1, { role_id: 2 })).rejects.toMatchObject({
        status: 403,
        message: 'The Super Admin role cannot be changed',
      });
    });

    it('cannot be deactivated', async () => {
      const save = jest.fn();
      const result = await mk({
        userRepository: { findOne: async () => ({ user_id: 1, role_id: 1 }), save },
      }).deactivateUsers([1], 2);
      expect(result.data).toEqual({
        updated: [],
        failed: [{ user_id: 1, message: 'Super admin user cannot be deactivated' }],
      });
      expect(save).not.toHaveBeenCalled();
    });
  });
});
