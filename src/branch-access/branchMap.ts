// branch-map.ts

type BranchJoin = {
  type: 'left' | 'inner';
  from: string;
  alias: string;
  condition: string;
};

type BranchConfig = {
  alias: string;
  joins: BranchJoin[];
  column: string;
  rawCondition?: boolean;
};

export const BRANCH_MAP: Record<string, BranchConfig> = {

  // =====================================================
  // USER (direct access)
  // =====================================================
  User: {
    alias: 'user',
    joins: [],
    column: 'user.branch_id',
  },

  // =====================================================
  // BRANCH (self filter)
  // =====================================================
  Branch: {
    alias: 'branch',
    joins: [],
    column: 'branch.branch_id',
  },

  // =====================================================
  // GENERIC CREATED BY
  // =====================================================
  CreatedByUser: {
    alias: 't',
    joins: [
      {
        type: 'left',
        from: 'users',
        alias: 'u',
        condition: 'u.user_id = t.created_by',
      },
    ],
    column: 'u.branch_id',
  },
};
