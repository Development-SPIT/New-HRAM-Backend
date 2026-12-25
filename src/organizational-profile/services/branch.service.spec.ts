import 'reflect-metadata';
jest.mock('../../common/mail/render-email', () => ({}));
process.env.COOKIES_ENCRYPTION ||= '0123456789abcdef0123456789abcdef';

const { BranchService } = require('./branch.service');

const mk = (Cls: any, over: any = {}) => Object.assign(Object.create(Cls.prototype), over);
const statusOf = (e: any) => e?.getStatus?.() ?? e?.status;

describe('Branch regressions (NA-3876)', () => {
  it('create-new-branch rejects a bad payload with 400 before touching the DB (NA-3876)', async () => {
    const svc = mk(BranchService, {
      dataSource: { createQueryRunner: () => { throw new Error('must not be reached'); } },
    });
    for (const p of [{}, { branch_name: '  ' }, { branch_name: 5 }, { branch_name: 'A', branch_email: 'nope' }, { branch_name: 'A', contact_number: 'abc' }, null]) {
      const err = await svc.createBranch(p, 1, 1).catch((e: any) => e);
      expect(statusOf(err)).toBe(400);
    }
  });
});

describe('Branches with active users stay in use', () => {
  const branches: Record<number, any> = {
    1: { branch_id: 1, branch_name: 'Pune', is_active: 1 },
    2: { branch_id: 2, branch_name: 'Delhi', is_active: 1 },
  };

  /** Query builder that reports three active users in branch 1. */
  const usersQb = () => {
    const qb: any = { getRawMany: async () => [{ branch_id: 1, user_count: '3' }] };
    for (const m of ['select', 'addSelect', 'where', 'andWhere', 'groupBy']) qb[m] = jest.fn(() => qb);
    return qb;
  };
  const caches = {
    redisService: { delByPattern: jest.fn() },
    dropdownCache: { invalidate: jest.fn(), invalidateMany: jest.fn() },
  };

  it('deactivate: refuses the branch in use and does the other one', async () => {
    const update: any = { execute: jest.fn() };
    for (const m of ['update', 'set', 'where']) update[m] = jest.fn(() => update);
    const svc = mk(BranchService, {
      ...caches,
      dataSource: { manager: { createQueryBuilder: usersQb } },
      branchRepository: {
        findOne: async ({ where }: any) => ({ ...branches[where.branch_id] }),
        createQueryBuilder: () => update,
      },
    });
    const result = await svc.deactivateBranches([1, 2], 9);
    expect(result.details.map((d: any) => d.status)).toEqual(['failed', 'success']);
    expect(result.message).toContain('Branch "Pune" has 3 active user(s)');
    expect(update.where).toHaveBeenCalledWith(expect.any(String), { ids: [2] });
  });

  it('delete: refuses the branch in use and does the other one', async () => {
    const saved: any[] = [];
    const manager = {
      createQueryBuilder: usersQb,
      findOne: async (_e: any, { where }: any) => ({ ...branches[where.branch_id] }),
      save: async (b: any) => saved.push(b),
      count: async () => 1,
    };
    const runner = Object.assign(
      Object.fromEntries(
        ['connect', 'startTransaction', 'commitTransaction', 'rollbackTransaction', 'release', 'query'].map((m) => [m, jest.fn()]),
      ),
      { manager },
    );
    const svc = mk(BranchService, { ...caches, dataSource: { createQueryRunner: () => runner } });
    const result = await svc.deleteBranchById([1, 2], 5);
    expect(result.failed).toEqual([expect.objectContaining({ branch_id: 1 })]);
    expect(saved.map((b) => b.branch_id)).toEqual([2]);
  });

  it('the list tells the screen which branches are blocked', async () => {
    const svc = mk(BranchService, { dataSource: { manager: { createQueryBuilder: usersQb } } });
    expect(await svc.addInUseFlags([{ branch_id: 1 }, { branch_id: 2 }])).toEqual([
      { branch_id: 1, canDeactivate: false, canDelete: false },
      { branch_id: 2, canDeactivate: true, canDelete: true },
    ]);
  });
});
