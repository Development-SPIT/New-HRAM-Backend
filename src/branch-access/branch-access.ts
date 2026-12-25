import { In } from 'typeorm';
import { BRANCH_MAP } from './branchMap';

export function applyBranchFilter({
  qb,
  repo,
  entityKey,
  alias,
  options,
  queryRunner,
  branchIds = [],
  allowUnscoped = false,
}: {
  qb?: any;
  repo?: any;
  entityKey: keyof typeof BRANCH_MAP;
  alias?: string;
  options?: any;
  queryRunner?: any;
  branchIds?: number[];
  /**
   * Explicitly permit an unscoped (all-branches) query. Callers that legitimately
   * operate org-wide should pass true; everything else should be scoped.
   */
  allowUnscoped?: boolean;
}) {
  if (!branchIds?.length) {
    // A3: an empty branchIds silently means "no filter". That is correct for a
    // genuine org-wide admin and WRONG for a malformed / missing branch_access
    // cookie, and the two are indistinguishable here. Log-only for now, matching
    // the BRANCH_SCOPE_ENFORCE rollout — flip to a throw once the logs are quiet.
    if (!allowUnscoped) {
      console.warn(
        `[BranchScope] UNSCOPED query on ${String(entityKey)} — branchIds is empty ` +
          `and allowUnscoped was not set. Returning ALL branches.`,
      );
    }
    return qb || options;
  }

  branchIds = branchIds.map(Number);

  const config = BRANCH_MAP[entityKey];
  if (!config) throw new Error(`Branch config not found for ${entityKey}`);

  // Clean alphanumeric param key — no special chars, no Date.now()
  const paramKey = `bf_${String(entityKey).replace(/[^a-zA-Z0-9]/g, '_')}_ids`;

  // ===========================
  // QUERY BUILDER
  // ===========================
  if (qb) {
    config.joins?.forEach((j) => {
      const existingAliases: string[] = qb.expressionMap?.aliases?.map(
        (a: any) => a.name
      ) ?? [];

      if (!existingAliases.includes(j.alias)) {
        qb.leftJoin(j.from, j.alias, j.condition);
      }
    });

    qb.andWhere(`${config.column} IN (:...${paramKey})`, {
      [paramKey]: branchIds,
    });

    return qb;
  }

  // ===========================
  // REPOSITORY (limited)
  // ===========================
  if (options) {
    if (!config.joins || config.joins.length === 0) {
      const columnName = config.column.split('.')[1];
      return {
        ...options,
        where: {
          ...options.where,
          [columnName]: In(branchIds),
        },
      };
    }

    throw new Error(
      `Use QueryBuilder for ${entityKey} (joins required for branch filter)`
    );
  }

  // ===========================
  // RAW SQL
  // ===========================
  if (queryRunner) {
    const joins = (config.joins || [])
      .map((j) => `LEFT JOIN ${j.from} ${j.alias} ON ${j.condition}`)
      .join('\n');

    const where = `${config.column} = ANY($1)`;
    const params = [branchIds];

    return { joins, where, params };
  }

  return qb;
}