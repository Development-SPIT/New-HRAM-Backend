import { userLimitFeatureId } from 'src/common/config/billing-product';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Not, Repository } from 'typeorm';
import { applyBranchFilter } from 'src/branch-access/branch-access';
import { RequestContextService } from 'src/common/context/request-context.service';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
import { ListViewDto } from 'src/common/listviewDTO/list-view.dto';
import {
  NotificationHelper,
  NotificationRecipient,
} from 'src/common/notifications/notifications.helper';
import {
  applyOffsetRaw,
  buildKeyset,
  buildListMeta,
  encodeCursor,
  finalizePage,
  getCachedCount,
} from 'src/common/pagination/keyset-pagination';
import { DropdownCacheService } from 'src/common/redis/dropdown-cache.service';
import { DROPDOWN } from 'src/common/redis/dropdown-entities';
import { RedisService } from 'src/common/redis/redis.service';
import { RestrictionUtil } from 'src/common/restriction/restriction-util';
import { buildPasswordLink } from 'src/common/session/password-reset-token';
import {
  assertSpecialPermission,
  requireAuthContext,
  SUPER_ADMIN_ROLE_ID,
} from 'src/common/session/special-permission';
import { UsageUtil } from 'src/common/usage/usage-util';
import { escapeLike } from 'src/common/utils/like';
import {
  InviteStatus,
  RegisterUserLogin,
} from 'src/organization_register/entities/register-user-login.entity';
import { buildListCacheKey } from 'src/utils/cache-service-helper';
import { Branch } from '../entity/branches.entity';
import { User } from '../entity/organizational-user.entity';
import { OrganizationService } from '../organizational-profile.service';
import { PolicyBuilderService } from '../policy-builder.service';
import {
  branchScopeKey,
  hashPassword,
  sanitizeValue,
  sanitizeValue2,
  saveUserProfileImageBase64,
  scopeIntegers,
} from '../profile-helpers';

/** User management: list, create, invite, edit, activate, delete. */
@Injectable()
export class OrganizationUserService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly notificationHelper: NotificationHelper,
    private readonly dropdownCache: DropdownCacheService,
    private readonly requestContext: RequestContextService,
    private readonly organizationService: OrganizationService,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(RegisterUserLogin)
    private readonly registerUser: Repository<RegisterUserLogin>,

    @InjectRepository(Branch)
    private readonly branchRepository: Repository<Branch>,

    @Optional()
    private readonly policyBuilderService?: PolicyBuilderService,
  ) {}

  /**
   * By-id guard for users. Throws NotFoundException when any listed user is
   * outside the caller's branches. The logged-in user is always allowed (NA-2820).
   */
  async assertUsersWithinBranchScope(
    userIds: number[],
    branchIds: number[] = [],
    loginUserId: number | null = null,
  ): Promise<void> {
    const scope = scopeIntegers(branchIds);
    if (!scope.length) return;

    const ids = [...new Set((userIds || []).map(Number))];
    if (!ids.length) return;

    const rows = await this.userRepository
      .createQueryBuilder('user')
      .select('user.user_id', 'user_id')
      .where('user.user_id IN (:...ids)', { ids })
      .andWhere(
        '(user.branch_id IN (:...scopeBranchIds) OR user.register_user_login_id = :scopeLoginId)',
        { scopeBranchIds: scope, scopeLoginId: loginUserId },
      )
      .getRawMany();

    const allowed = new Set(rows.map((r: any) => Number(r.user_id)));
    if (ids.some((id) => !allowed.has(id))) {
      throw new NotFoundException('User not found');
    }
  }

  /**
   * By-id guard for another user's data. A user may always read their own
   * record; for anyone else the caller's role must hold `action` (VIEW) on
   * Organization Setting > User (Super Admin always passes). Throws 403
   * otherwise. Role and tenant come from the verified session, never from the
   * request body.
   */
  async assertSelfOrUserViewPermission(
    req: any,
    targetUserId: number,
    message = 'You do not have permission to view other users.',
    action: 'view' | 'edit' = 'view',
  ): Promise<void> {
    const ctx = requireAuthContext(req);
    if (Number(targetUserId) === Number(ctx.tenantUserId)) return;
    if (Number(ctx.roleId) === SUPER_ADMIN_ROLE_ID) return;

    let allowed = false;
    try {
      const policies: any = await this.policyBuilderService?.getPoliciesByRole(
        String(ctx.roleId),
        ctx.organizationSchema,
      );
      const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
      allowed = !!policies?.modules
        ?.find((m: any) => norm(m.name) === norm('Organization Setting'))
        ?.submodules?.some(
          (s: any) =>
            norm(s.name) === norm('User') &&
            s.actions?.some(
              (a: any) => norm(a.code) === action && a.isAllowed === true,
            ),
        );
    } catch {
      allowed = false;
    }
    if (!allowed) throw new ForbiddenException(message);
  }

  /** 403 unless the signed-in caller's role holds the special permission. */
  async assertCallerPermission(req: any, attrKey: string, message?: string) {
    return assertSpecialPermission(
      this.dataSource.manager,
      req,
      attrKey,
      message,
    );
  }

  async resolveUserBulkSelectionIds(
    dto: any,
    branchIds: number[] = [],
    loginUserId: number | null = null,
  ): Promise<number[]> {
    if (!dto?.isSelectAll) {
      const ids = Array.isArray(dto?.userIds)
        ? dto.userIds
        : Array.isArray(dto?.ids)
          ? dto.ids
          : [];
      const explicitIds = ids
        .map(Number)
        .filter((id: number) => !Number.isNaN(id));
      await this.assertUsersWithinBranchScope(
        explicitIds,
        branchIds,
        loginUserId,
      );
      return explicitIds;
    }

    const qb = this.userRepository
      .createQueryBuilder('user')
      .leftJoin('user.user_role', 'role')
      .leftJoin('user.user_department', 'department')
      .leftJoin('user.user_designation', 'designation')
      .leftJoin('user.branch', 'branch')
      .select('user.user_id', 'user_id')
      .where('user.is_deleted = 0')
      .andWhere('(user.role_id IS NULL OR user.role_id != 1)');

    const searchArray = Array.isArray(dto?.search) ? dto.search : [];
    searchArray.forEach((s: any, index: number) => {
      if (!s?.values?.length) return;
      const value = s.values
        .map((v: string) => v.trim())
        .filter(Boolean)
        .join(' ');
      if (!value) return;
      const term = value.replace(/\s+/g, ' ');
      qb.andWhere(
        `(
          user.first_name ILIKE :search${index}
          OR user.middle_name ILIKE :search${index}
          OR user.last_name ILIKE :search${index}
          OR CONCAT_WS(' ', user.first_name, user.last_name) ILIKE :search${index}
          OR CONCAT_WS(' ', user.first_name, user.middle_name, user.last_name) ILIKE :search${index}
          OR user.users_business_email ILIKE :search${index}
          OR user.phone_number ILIKE :search${index}
          OR user.emp_id ILIKE :search${index}
          OR role.role_name ILIKE :search${index}
          OR department.department_name ILIKE :search${index}
          OR designation.designation_name ILIKE :search${index}
          OR branch.branch_name ILIKE :search${index}
        )`,
        { [`search${index}`]: `%${escapeLike(term)}%` },
      );
    });

    const filters = Array.isArray(dto?.filters) ? dto.filters : [];
    for (const f of filters) {
      if (!Array.isArray(f?.values) || !f.values.length) continue;
      const values = f.values
        .map((v: any) => String(v).trim())
        .filter((v: string) => v && v.toLowerCase() !== 'all');
      if (!values.length) continue;

      switch (f.column) {
        case 'status': {
          const statusValues: number[] = [];
          if (values.includes('1')) statusValues.push(1);
          if (values.includes('2')) statusValues.push(0);
          if (statusValues.length === 1) {
            qb.andWhere('user.is_active = :isActive', {
              isActive: statusValues[0],
            });
          }
          break;
        }
        case 'role_id':
          qb.andWhere('user.role_id IN (:...roleIds)', {
            roleIds: values.map(Number),
          });
          break;
        case 'department_id':
          qb.andWhere('user.department_id IN (:...deptIds)', {
            deptIds: values.map(Number),
          });
          break;
        case 'branch_id':
          qb.andWhere('user.branch_id IN (:...branchIdsFilter)', {
            branchIdsFilter: values.map(Number),
          });
          break;
      }
    }

    if (branchIds.length) {
      if (loginUserId) {
        qb.andWhere(
          '(user.branch_id IN (:...branchIds) OR user.register_user_login_id = :loginUserId)',
          { branchIds, loginUserId },
        );
      } else {
        qb.andWhere('user.branch_id IN (:...branchIds)', { branchIds });
      }
    }

    const excludeIds = Array.isArray(dto?.excludeIds)
      ? dto.excludeIds.map(Number).filter((id: number) => !Number.isNaN(id))
      : [];
    if (excludeIds.length) {
      qb.andWhere('user.user_id NOT IN (:...excludeIds)', { excludeIds });
    }

    const rows = await qb.getRawMany();
    return rows.map((r: any) => Number(r.user_id));
  }

  async getUserByPublicID(public_user_id: number): Promise<number> {

    // `users` lives in the tenant schema. This used to be
    // `dataSource.getRepository(User).findOne(...)`, which emits an UNQUALIFIED
    // `users` and therefore depends on the `search_path` of whichever pooled
    // connection it happens to land on. SetSchemaMiddleware applies
    // `SET search_path` via dataSource.query(), which is session-scoped to one
    // pooled connection and released immediately — so any later query can land
    // on a connection whose search_path is still `public`, producing
    // `relation "users" does not exist`.
    //
    // Symptom: createBranch commits, releases its QueryRunner, and the very next
    // getUserByPublicID() call (super-admin check in the controller) reuses that
    // just-released connection and blows up AFTER the branch was already saved.
    //
    // Qualify the schema explicitly, exactly as createBranch already does for
    // `${fullSchemaName}.users`, so the query is connection-independent.
    //
    // TENANCY: `users` exists ONLY inside a tenant schema — it is created as
    // `CREATE TABLE IF NOT EXISTS ${schemaName}.users` during onboarding, and
    // there is no `public.users`. The PUBLIC side of this lookup is
    // `public.register_user_login` (a global login row); `users.register_user_login_id`
    // links back to it. So this method translates a PUBLIC login id into the
    // CURRENT TENANT's local `users.user_id`, and must never read another schema.
    //
    // The schema comes from RequestContextService, which SetSchemaMiddleware
    // populates per-request from this request's own encrypted cookie (stored in
    // AsyncLocalStorage), so it cannot bleed across requests or tenants.
    const schema = this.requestContext.get<string>('schema');

    // Fail loudly rather than falling back to `public`: there is no public.users,
    // and silently resolving to any other schema would be a cross-tenant read.
    // Tenant schemas are always `org_<name>` (see OrganisationSchemaManager).
    if (!schema || !/^org_[A-Za-z0-9_]+$/.test(schema)) {
      throw new HttpException(
        {
          status: HttpStatus.BAD_REQUEST,
          message: 'Organization schema could not be resolved for this request',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const rows = await this.dataSource.query(
      `SELECT user_id FROM ${schema}.users WHERE register_user_login_id = $1 LIMIT 1`,
      [public_user_id],
    );


    if (!rows?.length) {
      throw new HttpException(
        { status: HttpStatus.BAD_REQUEST, message: 'Invalid user ID' },
        HttpStatus.BAD_REQUEST,
      );
    }

    return Number(rows[0].user_id);
  }

  async getPublicUserID(private_user_id: number): Promise<number> {

    const userExists = await this.dataSource.getRepository(User).findOne({
      where: { user_id: private_user_id },
      select: {
        user_id: true,
        register_user_login_id: true,
      },
    });


    if (!userExists) {
      throw new HttpException(
        { status: HttpStatus.BAD_REQUEST, message: 'Invalid private user ID' },
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!userExists.register_user_login_id) {
      throw new HttpException(
        {
          status: HttpStatus.BAD_REQUEST,
          message: 'Public user ID not linked',
        },
        HttpStatus.BAD_REQUEST,
      );
    }


    return userExists.register_user_login_id;
  }

  async getUserIdByRegisterLoginId(
    registerUserLoginId: number,
  ): Promise<number> {
    const user = await this.userRepository.findOne({
      where: {
        register_user_login_id: registerUserLoginId,
        is_deleted: 0,
        is_active: 1,
      },
      select: ['user_id'],
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user.user_id;
  }

  // ORGANIZATION PROFILE APIS

  async getUserDropdown(branchIds: number[] = []) {
    return this.dropdownCache.getOrSet(
      DROPDOWN.USER,
      { branchIds },
      async () => {
        const qb = this.userRepository
          .createQueryBuilder('user')
          .where('user.is_deleted = :isDeleted', { isDeleted: 0 })
          .andWhere('user.is_active = :isActive', { isActive: 1 });

        applyBranchFilter({
          qb,
          entityKey: 'User',
          branchIds,
        });

        const users = await qb.getMany();

        return users.map((user) => ({
          label: `${user.first_name ?? ''} ${user.last_name ?? ''}`.trim(),
          value: user.user_id,
          is_active: user.is_active,
        }));
      },
    );
  }

  async fetchAllUsers2(
    branch_id?: number,
    department_id?: number,
    branchIds: number[] = [],
    loginUserId: number | null = null,
  ): Promise<any> {
    try {
      let query = this.dataSource
        .getRepository(User)
        .createQueryBuilder('users')
        .leftJoinAndSelect('users.user_role', 'user_role')
        .where('users.is_active = 1')
        .andWhere('users.is_deleted = 0');

      // Caller's branch scope (NA-2820: the logged-in user is always included)
      const scope = scopeIntegers(branchIds);
      if (scope.length) {
        query = query.andWhere(
          '(users.branch_id IN (:...scopeBranchIds) OR users.register_user_login_id = :scopeLoginId)',
          { scopeBranchIds: scope, scopeLoginId: loginUserId },
        );
      }

      // Optional branch filter
      if (branch_id) {
        query = query.andWhere('users.branch_id = :branch_id', { branch_id });
      }

      // Optional department filter
      if (department_id) {
        query = query.andWhere('users.department_id = :department_id', {
          department_id,
        });
      }

      const result = await query.orderBy('users.first_name', 'ASC').getMany();

      if (!result || result.length === 0) {
        return { message: 'No users found.', data: [] };
      }

      // The password hash never leaves the server.
      const data = result.map(({ password, ...user }) => user);
      return { message: 'Users fetched successfully', data };
    } catch (error) {
      console.error('Error fetching users:', error);
      throw new BadRequestException(
        `Error fetching Users: ${safeErrorMessage(error)}`,
      );
    }
  }

  async fetchOrganizationUsers2(dto: ListViewDto, branchIds: number[] = []) {

    if ((dto as any)?.jumpToLast) {
      dto.isLastPageMode = true;
    }
    try {
      // ======================
      // REDIS CACHE KEY
      // ======================
      const cacheKey = buildListCacheKey({
        prefix: `organization-users:${branchScopeKey(branchIds)}`,
        dto: dto,
        schema: dto.schema,
        login_user_id: dto.login_user_id,
      });

      const cached = await this.redisService.get(cacheKey);

      if (cached) {
        return cached;
      }

      // ======================
      // INPUT
      // ======================
      const d: any = dto;
      const limit = Math.min(
        Math.max(Number(dto.pagination?.limit || 10), 1),
        100,
      );
      const searchArray = dto.search || [];
      const filters = dto.filters || [];
      const sortArray = dto.sort || [];

      const knownTotalRaw =
        (dto as any)?.knownTotal ?? (dto as any)?.known_total;
      const knownTotalVal =
        knownTotalRaw != null && !Number.isNaN(Number(knownTotalRaw))
          ? Number(knownTotalRaw)
          : null;

      // ---- Unified keyset contract ----
      // cursor is now an OPAQUE STRING. (Legacy object cursors are ignored.)
      const cursorToken: string | null =
        typeof d.cursor === 'string' ? d.cursor : null;
      const direction: 'next' | 'prev' =
        d.direction === 'prev' ? 'prev' : 'next';

      const jumpToLast: boolean = Boolean(d.jumpToLast || dto.isLastPageMode);

      if (jumpToLast) {
        dto.isLastPageMode = true;
      }

      const jumpPage: number | undefined = d.page ? Number(d.page) : undefined;
      const usingOffset = !!jumpPage && jumpPage > 1 && !jumpToLast;

      // NA-2820: logged-in user's public login id (users.register_user_login_id)
      const loginUserId =
        dto.login_user_id != null && !Number.isNaN(Number(dto.login_user_id))
          ? Number(dto.login_user_id)
          : null;

      // ======================
      // APPLY SEARCH AND FILTERS
      // ======================
      const applySearchAndFilters = (qb: any) => {
        // Search
        searchArray.forEach((s, index) => {
          if (!s.values?.length) return;
          const value = s.values
            .map((v) => v.trim())
            .filter(Boolean)
            .join(' ');
          if (!value) return;

          // NA-2823: the User Name column shows the FULL name, but search only
          // matched first_name / last_name separately, so "First Last" (or a
          // name with a middle name) never matched. Also search department /
          // designation, and collapse repeated spaces in the term.
          const term = value.replace(/\s+/g, ' ');
          qb.andWhere(
            `(
            user.first_name ILIKE :search${index}
            OR user.middle_name ILIKE :search${index}
            OR user.last_name ILIKE :search${index}
            OR CONCAT_WS(' ', user.first_name, user.last_name) ILIKE :search${index}
            OR CONCAT_WS(' ', user.first_name, user.middle_name, user.last_name) ILIKE :search${index}
            OR user.users_business_email ILIKE :search${index}
            OR user.phone_number ILIKE :search${index}
            OR user.emp_id ILIKE :search${index}
            OR role.role_name ILIKE :search${index}
            OR department.department_name ILIKE :search${index}
            OR designation.designation_name ILIKE :search${index}
            OR branch.branch_name ILIKE :search${index}
          )`,
            { [`search${index}`]: `%${escapeLike(term)}%` },
          );
        });

        // Filters
        for (const f of filters) {
          if (!Array.isArray(f.values) || !f.values.length) continue;
          const values = f.values
            .map((v) => String(v).trim())
            .filter((v) => v && v.toLowerCase() !== 'all');
          if (!values.length) continue;

          switch (f.column) {
            case 'status': {
              const statusValues: number[] = [];
              if (values.includes('1')) statusValues.push(1);
              if (values.includes('2')) statusValues.push(0);
              if (statusValues.length === 1) {
                qb.andWhere('user.is_active = :isActive', {
                  isActive: statusValues[0],
                });
              }
              break;
            }
            case 'role_id':
              qb.andWhere('user.role_id IN (:...roleIds)', {
                roleIds: values.map(Number),
              });
              break;
            case 'department_id':
              qb.andWhere('user.department_id IN (:...deptIds)', {
                deptIds: values.map(Number),
              });
              break;
            case 'branch_id':
              qb.andWhere('user.branch_id IN (:...branchIdsFilter)', {
                branchIdsFilter: values.map(Number),
              });
              break;
          }
        }

        // Branch filter
        // NA-2820: the primary user created at organisation registration has
        // branch_id = NULL (no branch exists yet). Once branches are added the
        // user's branch_access is non-empty, so `branch_id IN (...)` dropped
        // the logged-in user from their own User list. Always include the
        // logged-in user themself; other users stay branch-scoped.
        if (branchIds.length) {
          if (loginUserId) {
            qb.andWhere(
              '(user.branch_id IN (:...branchIds) OR user.register_user_login_id = :loginUserId)',
              { branchIds, loginUserId },
            );
          } else {
            qb.andWhere('user.branch_id IN (:...branchIds)', { branchIds });
          }
        }
      };

      // ======================
      // BUILD BASE QUERY
      // ======================
      const buildBaseQuery = (qb: any) => {
        return qb
          .select([
            'user.user_id',
            'user.first_name',
            'user.last_name',
            'user.profile_image',
            'user.users_business_email',
            'user.phone_number',
            'user.last_login',
            'user.emp_id',
            'user.is_active',
            'user.created_at',
            'user.role_id',
            'user.department_id',
            'user.branch_id',
            'role.role_id',
            'role.role_name',
            'department.department_id',
            'department.department_name',
            'designation.designation_id',
            'designation.designation_name',
            'branch.branch_id',
            'branch.branch_name',
            'publicLogin.invite_status',
            'publicLogin.invite_expires_at',
            'publicLogin.passwordSet',
          ])
          .leftJoin('user.user_role', 'role')
          .leftJoin('user.user_department', 'department')
          .leftJoin('user.user_designation', 'designation')
          .leftJoin('user.user_branch', 'branch')
          .leftJoin('user.userLogintable', 'publicLogin')
          .where('user.is_deleted = 0');
      };

      // ======================
      // COUNT QUERY (Redis-cached — key = filters + search + branch only)
      // ======================
      // NA-2820: key must include the tenant schema and the logged-in user —
      // the result now depends on both (and previously different orgs with the
      // same filters shared one cached count).
      const countKey =
        'organization-users-count:' +
        JSON.stringify({
          schema: dto.schema,
          loginUserId,
          search: searchArray,
          filters,
          branchIds,
        });
      const total = await getCachedCount(
        this.redisService,
        countKey,
        async () => {
          const countQb = buildBaseQuery(
            this.userRepository.createQueryBuilder('user'),
          );
          applySearchAndFilters(countQb);
          return countQb.getCount();
        },
        30,
        knownTotalVal,
      );

      // ======================
      // MAIN QUERY
      // ======================
      const qb = buildBaseQuery(this.userRepository.createQueryBuilder('user'));
      applySearchAndFilters(qb);

      // ======================
      // SORTING
      // ======================
      const sortableMap: Record<string, string> = {
        // Shown as "First Last"
        user_name: `concat_ws(' ', NULLIF(user.first_name, ''), NULLIF(user.last_name, ''))`,
        first_name: 'user.first_name',
        last_name: 'user.last_name',
        users_business_email: 'user.users_business_email',
        email: 'user.users_business_email',
        phone_number: 'user.phone_number',
        phone: 'user.phone_number',
        emp_id: 'user.emp_id',
        is_active: 'user.is_active',
        created_at: 'user.created_at',
        role: 'role.role_name',
        role_id: 'role.role_name',
        department: 'department.department_name',
        department_id: 'department.department_name',
        branch: 'branch.branch_name',
        branch_id: 'branch.branch_name',
        // Same rule as user_state below; the labels sort alphabetically.
        status_sort: `(CASE
          WHEN user.is_active = 0 THEN 'INACTIVE'
          WHEN publicLogin.invite_status = '${InviteStatus.ACCEPTED}' THEN 'ACTIVE'
          WHEN publicLogin.invite_status = '${InviteStatus.EXPIRED}'
            OR (publicLogin.invite_status = '${InviteStatus.INVITED}' AND publicLogin.invite_expires_at < NOW()) THEN 'REINVITE'
          WHEN publicLogin.invite_status = '${InviteStatus.INVITED}' THEN 'INVITED'
          ELSE 'ACTIVE'
        END)`,
        last_login: 'user.last_login',
      };

      // Resolvers so the cursor's sort value is read correctly even when the
      // API sort column differs from the entity property (e.g. email/relations).
      const idColumn = 'user_id';
      const idDbColumn = 'user.user_id';
      const defaultSort = { column: 'first_name', order: 'ASC' as const };
      const sortValueResolvers: Record<string, (u: any) => any> = {
        user_name: (u) => [u.first_name, u.last_name].filter(Boolean).join(' '),
        first_name: (u) => u.first_name ?? null,
        last_name: (u) => u.last_name ?? null,
        users_business_email: (u) => u.users_business_email ?? null,
        email: (u) => u.users_business_email ?? null,
        phone_number: (u) => u.phone_number ?? null,
        phone: (u) => u.phone_number ?? null,
        emp_id: (u) => u.emp_id ?? null,
        is_active: (u) => u.is_active ?? null,
        created_at: (u) => u.created_at ?? null,
        role: (u) => u.user_role?.role_name ?? null,
        role_id: (u) => u.user_role?.role_name ?? null,
        department: (u) => u.user_department?.department_name ?? null,
        department_id: (u) => u.user_department?.department_name ?? null,
        branch: (u) => u.user_branch?.branch_name ?? null,
        branch_id: (u) => u.user_branch?.branch_name ?? null,
        status_sort: (u) => sortStateOf(u),
        last_login: (u) => u.last_login ?? null,
      };

      const SORT_ALIASES: Record<string, string> = {
        status: 'status_sort',
      };
      const userSort = (sortArray || []).map((s: any) =>
        SORT_ALIASES[s?.column] ? { ...s, column: SORT_ALIASES[s.column] } : s,
      );

      // ======================
      // KEYSET / OFFSET / LAST-PAGE — shared core owns ORDER BY + cursor predicate.
      // ======================
      let plan;
      if (jumpToLast) {
        plan = buildKeyset({
          qb,
          columnMap: sortableMap,
          sort: userSort,
          defaultSort,
          idColumn,
          idDbColumn,
          cursor: null,
          direction: 'prev',
        });
      } else if (usingOffset) {
        plan = buildKeyset({
          qb,
          columnMap: sortableMap,
          sort: userSort,
          defaultSort,
          idColumn,
          idDbColumn,
          cursor: null,
          direction: 'next',
        });
        applyOffsetRaw(qb, jumpPage!, limit);
      } else {
        plan = buildKeyset({
          qb,
          columnMap: sortableMap,
          sort: userSort,
          defaultSort,
          idColumn,
          idDbColumn,
          cursor: cursorToken,
          direction,
        });
      }

      // ======================
      // FETCH ROWS (limit+1 for keyset; exact limit for offset)
      // ======================
      const entities = usingOffset
        ? await qb.getMany()
        : await qb.limit(limit + 1).getMany();

      // ======================
      // TRANSFORM DATA
      // The resolved sort value is attached under plan.sortColumn so finalizePage
      // can build correct opaque cursors.
      // ======================
      const resolveSortValue =
        sortValueResolvers[plan.sortColumn] ??
        ((u: any) => u[plan.sortColumn] ?? null);
      function sortStateOf(u: any): string {
        const st = u.userLogintable?.invite_status;
        const exp = u.userLogintable?.invite_expires_at
          ? new Date(u.userLogintable.invite_expires_at)
          : null;
        if (u.is_active === 0) return 'INACTIVE';
        if (st === InviteStatus.ACCEPTED) return 'ACTIVE';
        if (
          st === InviteStatus.EXPIRED ||
          (st === InviteStatus.INVITED && exp && exp < new Date())
        )
          return 'REINVITE';
        if (st === InviteStatus.INVITED) return 'INVITED';
        return 'ACTIVE';
      }

      const mergedRows = entities.map((user: any) => {
        const inviteStatus = user.userLogintable?.invite_status;
        const inviteExpiresAt = user.userLogintable?.invite_expires_at
          ? new Date(user.userLogintable.invite_expires_at)
          : null;
        const isExpiredByDate = inviteExpiresAt && inviteExpiresAt < new Date();

        let effectiveInviteStatus = inviteStatus;
        if (inviteStatus === InviteStatus.INVITED && isExpiredByDate) {
          effectiveInviteStatus = InviteStatus.EXPIRED;
        }

        const isAccepted = effectiveInviteStatus === InviteStatus.ACCEPTED;

        let user_state: 'ACTIVE' | 'INACTIVE' | 'INVITED' | 'EXPIRED' =
          'ACTIVE';

        if (user.is_active === 0) {
          user_state = 'INACTIVE';
        } else if (isAccepted) {
          user_state = 'ACTIVE';
        } else if (effectiveInviteStatus === InviteStatus.EXPIRED) {
          user_state = 'EXPIRED';
        } else if (effectiveInviteStatus === InviteStatus.INVITED) {
          user_state = 'INVITED';
        }

        return {
          ...user,
          user_state,
          invite_status: effectiveInviteStatus,
          invite_expires_at: inviteExpiresAt,
          canReinvite:
            !isAccepted &&
            (user_state === 'INVITED' || user_state === 'EXPIRED'),
          canDelete: true,
          canDeactivate: true,
          [plan.sortColumn]: resolveSortValue(user),
        };
      });

      const totalPages = total > 0 ? Math.max(1, Math.ceil(total / limit)) : 1;

      let data: any[];
      let meta;

      if (usingOffset) {
        data = mergedRows;
        const firstRow = data[0];
        const lastRow = data[data.length - 1];
        meta = buildListMeta({
          page: {
            data,
            startCursor: firstRow
              ? encodeCursor({
                  v: firstRow[plan.sortColumn] ?? null,
                  id: firstRow[idColumn],
                })
              : null,
            endCursor: lastRow
              ? encodeCursor({
                  v: lastRow[plan.sortColumn] ?? null,
                  id: lastRow[idColumn],
                })
              : null,
            hasNextPage: jumpPage! < totalPages,
            hasPrevPage: jumpPage! > 1,
          },
          limit,
          total,
          currentPage: jumpPage!,
        });
      } else {
        const page = finalizePage({
          rows: mergedRows,
          limit,
          plan,
          idColumn,
          hadCursor: !!cursorToken,
        });
        data = page.data;

        if (jumpToLast) {
          page.hasNextPage = false;
          page.hasPrevPage = total > data.length;
        }
        meta = buildListMeta({
          page,
          limit,
          total,
          currentPage: jumpToLast ? totalPages : 1,
        });
      }

      // ======================
      // RESPONSE
      // ======================
      if (plan.sortColumn === 'status_sort') {
        data = data.map(
          ({ [plan.sortColumn]: _cursorOnly, ...row }: any) => row,
        );
      }
      const response = {
        success: true,
        message: data.length
          ? 'Users retrieved successfully.'
          : 'No users found.',
        data,
        meta,
      };

      // ======================
      // Save To Redis
      // ======================
      await this.redisService.set(
        cacheKey,
        response,
        300, // 5 minutes
      );

      return response;
    } catch (error) {
      console.error('fetchOrganizationUsers ERROR:', error);
      throw new BadRequestException(safeErrorMessage(error));
    }
  }

  async fetchSingleUsersData(user_id: number) {
    if (!user_id) throw new BadRequestException('User ID is required');

    try {
      const user = await this.userRepository.findOne({
        where: { user_id, is_deleted: 0 },
        relations: [
          'user_role',
          'user_designation',
          'user_department',
        ],
      });

      if (!user) {
        return {
          status: 404,
          message: `User with ID ${user_id} not found`,
          data: null,
        };
      }

      let branchArray: number[] = [];

      const branchesValue = user.branches as string | number[] | null;

      if (Array.isArray(branchesValue)) {
        branchArray = branchesValue;
      } else if (
        typeof branchesValue === 'string' &&
        branchesValue.trim() !== ''
      ) {
        branchArray = branchesValue.replace(/[{}]/g, '').split(',').map(Number);
      }

      let branches = [];
      if (branchArray.length > 0) {
        branches = await this.branchRepository
          .createQueryBuilder('branch')
          .where('branch.branch_id IN (:...branchIds)', {
            branchIds: branchArray,
          })
          .select(['branch.branch_id', 'branch.branch_name'])
          .getMany();
      }

      const { password: _userPassword, ...safeUser } = user as any;
      const formattedUser = {
        ...safeUser,
        branch: branches.map((b) => b.branch_id), // ✅ just IDs
      };

      return {
        status: 200,
        message: 'User fetched successfully',
        data: formattedUser,
      };
    } catch (error) {
      return {
        status: 500,
        message: 'An error occurred while fetching the user',
        error: safeErrorMessage(error),
      };
    }
  }

  async uploadUserProfileImage(file: Express.Multer.File) {
    try {
      // The file was already checked and saved into the caller's own
      // organization folder by TenantFileInterceptor.
      const dbPath = (file as any)?.storedPath;
      if (!dbPath) {
        throw new BadRequestException('No valid image was received.');
      }

      return {
        status: HttpStatus.OK,
        message: 'Profile image uploaded successfully',
        data: { profile_image: dbPath },
      };
    } catch (error) {
      console.error('Error uploading profile image:', error);
      throw error;
    }
  }

  async createNewUser(
    payload: any,
    organizationId: number,
    createdBy: number,
    verifiedOrgId?: number,
  ) {
    const tenantSchema = this.requestContext.get<string>('schema');
    if (!tenantSchema || !/^org_[A-Za-z0-9_]+$/.test(tenantSchema)) {
      throw new HttpException(
        {
          status: HttpStatus.BAD_REQUEST,
          message: 'Organization schema could not be resolved for this request',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    // Super Admin is never assignable through the API (the UI hides it too)
    if (payload?.role_id !== undefined && Number(payload.role_id) === 1) {
      throw new ForbiddenException('Super Admin role cannot be assigned');
    }

    const userId = await this.getUserByPublicID(createdBy);

    const featureIdForUserCreation = userLimitFeatureId();
    const enableFeatureRestriction =
      process.env.ENABLE_FEATURE_RESTRICTION === 'true';

    const isInviteFlow = payload.invite_user === true;
    const forceReset = payload.force_password_change_first_login === true;

    let maxUsers: number | null = null;
    let totalUsers = 0;

    // ==============================
    // STEP 1: Restriction Check
    // ==============================
    if (enableFeatureRestriction) {
      const { assetRestriction, billingRestriction } =
        await RestrictionUtil.checkRestrictionAndLimitation(
          organizationId,
          featureIdForUserCreation,
        );

      // A limit of 0 is a real limit (no free seat), so test for null/empty
      // rather than truthiness
      const hasValue = (v: any) =>
        v !== undefined && v !== null && v !== '' && !isNaN(Number(v));
      if (hasValue(billingRestriction?.value)) {
        maxUsers = Number(billingRestriction.value);
      } else if (hasValue(assetRestriction?.overrideValue)) {
        maxUsers = Number(assetRestriction.overrideValue);
      }

      if (maxUsers !== null) {
        const userCountRows: Array<{ count: string }> =
          await this.dataSource.query(
            `SELECT COUNT(*) AS count FROM "${tenantSchema}"."users"
             WHERE organization_id = $1 AND is_deleted = 0`,
            [organizationId],
          );
        totalUsers = Number(userCountRows[0].count);

        if (totalUsers >= maxUsers) {
          throw new HttpException(
            `User creation limit reached — max ${maxUsers}`,
            HttpStatus.FORBIDDEN,
          );
        }
      }
    }

    // ==============================
    // STEP 2: Duplicate Checks
    // ==============================
    const primaryUserLogin = await this.registerUser.findOne({
      where: {
        organization_id: organizationId,
        is_primary_user: 'Y',
        is_deleted: 0,
      },
    });

    if (!primaryUserLogin) {
      throw new HttpException(
        'Primary user not found for this organization.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const orgBillingId = primaryUserLogin.org_billing_id;

    if (payload.phone_number) {
      const [existingUserRows, existingPublicUser] = await Promise.all([
        this.dataSource.query(
          `SELECT 1 FROM "${tenantSchema}"."users"
           WHERE phone_number = $1 LIMIT 1`,
          [payload.phone_number],
        ),
        this.registerUser.findOne({
          where: { phone_number: payload.phone_number },
        }),
      ]);

      if (existingUserRows.length > 0 || existingPublicUser) {
        throw new ConflictException(
          `Phone number '${payload.phone_number}' already exists.`,
        );
      }
    }

    if (payload.emp_id) {
      const existingEmpRows = await this.dataSource.query(
        `SELECT 1 FROM "${tenantSchema}"."users"
         WHERE emp_id = $1 AND organization_id = $2 LIMIT 1`,
        [payload.emp_id, organizationId],
      );
      if (existingEmpRows.length > 0) {
        throw new ConflictException(
          `Employee ID '${payload.emp_id}' already exists.`,
        );
      }
    }

    const existingEmailPublic = await this.registerUser.findOne({
      where: { business_email: payload.users_business_email },
    });
    if (existingEmailPublic) {
      throw new ConflictException(
        `Email '${payload.users_business_email}' already exists.`,
      );
    }

    // ==============================
    // STEP 3: Password Handling
    // ==============================
    let hashedPassword: string | null = null;
    if (payload.password) {
      hashedPassword = await hashPassword(payload.password);
    }

    const INVITATION_LINK_EXPIRES_AT = new Date(
      Date.now() + 48 * 60 * 60 * 1000,
    );

    // ✅ Moved outside transaction so we can fire-and-forget after response
    let notificationData: {
      savedUser: any;
      creatorUser: any;
      isInviteFlow: boolean;
      forceReset: boolean;
      payload: any;
    } | null = null;

    // ==============================
    // 🔥 TRANSACTION START
    // ==============================
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let savedUserLogin: any;
    let savedUser: any;

    try {
      await queryRunner.query(
        `SET LOCAL search_path TO "${tenantSchema}", public`,
      );

      const registerRepo = queryRunner.manager.getRepository(
        this.registerUser.target,
      );
      const userRepo = queryRunner.manager.getRepository(
        this.userRepository.target,
      );

      // ==============================
      // STEP 4: LOGIN CREATION
      // ==============================
      if (!isInviteFlow && payload.password && !forceReset) {
        savedUserLogin = await registerRepo.save(
          registerRepo.create({
            first_name: payload.first_name,
            last_name: payload.last_name,
            business_email: payload.users_business_email,
            phone_number: payload.phone_number,
            organization_id: organizationId,
            org_billing_id: orgBillingId,
            password: hashedPassword,
            invite_status: InviteStatus.ACCEPTED,
            invite_expires_at: null,
            verified: true,
            passwordSet: true,
            passwordReset: 'N',
            is_primary_user: 'N',
            organization: { organization_id: organizationId },
          }),
        );
      } else if (!isInviteFlow && payload.password && forceReset) {
        savedUserLogin = await registerRepo.save(
          registerRepo.create({
            first_name: payload.first_name,
            last_name: payload.last_name,
            business_email: payload.users_business_email,
            phone_number: payload.phone_number,
            organization_id: organizationId,
            org_billing_id: orgBillingId,
            password: hashedPassword,
            invite_status: InviteStatus.ACCEPTED,
            invite_expires_at: null,
            force_password_change: true,
            verified: true,
            passwordSet: false,
            passwordReset: 'Y',
            is_primary_user: 'N',
            organization: { organization_id: organizationId },
          }),
        );
      } else if (isInviteFlow && payload.password && !forceReset) {
        savedUserLogin = await registerRepo.save(
          registerRepo.create({
            first_name: payload.first_name,
            last_name: payload.last_name,
            business_email: payload.users_business_email,
            phone_number: payload.phone_number,
            organization_id: organizationId,
            org_billing_id: orgBillingId,
            password: hashedPassword,
            invite_status: InviteStatus.INVITED,
            invite_expires_at: INVITATION_LINK_EXPIRES_AT,
            verified: true,
            passwordSet: true,
            passwordReset: 'N',
            is_primary_user: 'N',
            organization: { organization_id: organizationId },
          }),
        );
      } else if (isInviteFlow && payload.password && forceReset) {
        savedUserLogin = await registerRepo.save(
          registerRepo.create({
            first_name: payload.first_name,
            last_name: payload.last_name,
            business_email: payload.users_business_email,
            phone_number: payload.phone_number,
            organization_id: organizationId,
            org_billing_id: orgBillingId,
            password: hashedPassword,
            invite_status: InviteStatus.INVITED,
            invite_expires_at: INVITATION_LINK_EXPIRES_AT,
            verified: true,
            passwordSet: false,
            passwordReset: 'Y',
            is_primary_user: 'N',
            organization: { organization_id: organizationId },
          }),
        );
      } else if (isInviteFlow && !payload.password) {
        savedUserLogin = await registerRepo.save(
          registerRepo.create({
            first_name: payload.first_name,
            last_name: payload.last_name,
            business_email: payload.users_business_email,
            phone_number: payload.phone_number,
            organization_id: organizationId,
            org_billing_id: orgBillingId,
            invite_status: InviteStatus.INVITED,
            invite_expires_at: INVITATION_LINK_EXPIRES_AT,
            password: null,
            verified: false,
            passwordReset: 'Y',
            is_primary_user: 'N',
            organization: { organization_id: organizationId },
          }),
        );
      }

      // ==============================
      // STEP 2.6: Save Profile Image
      // ==============================
      let profileImagePath: string | null = null;

      if (payload.documents?.[0]?.base64) {
        try {
          profileImagePath = await saveUserProfileImageBase64(
            payload.documents[0].base64,
            verifiedOrgId,
          );

        } catch (err) {
          console.error('⚠️ Failed to save profile image:', err.message);
        }
      }

      // ==============================
      // STEP 5: USER CREATION
      // ==============================
      const DEFAULT_ROLE_ID = 4;
      const branchId = payload.branch_id ? Number(payload.branch_id) : null;
      const branchAccessSet = new Set<number>([
        ...(payload.branch_access || []).map(Number),
      ]);
      if (branchId) branchAccessSet.add(branchId);

      const newUser = userRepo.create({
        profile_image: profileImagePath || payload.profile_image || null,
        emp_id: payload.emp_id || null,
        created_by: userId,
        first_name: payload.first_name,
        middle_name: payload.middle_name || '',
        last_name: payload.last_name,
        users_business_email: payload.users_business_email,
        phone_number: payload.phone_number,
        branch_id: branchId,
        role_id: payload.role_id ? Number(payload.role_id) : DEFAULT_ROLE_ID,
        designation_id: payload.designation_id
          ? Number(payload.designation_id)
          : null,
        department_id: payload.department_id
          ? Number(payload.department_id)
          : null,
        street: payload.street || null,
        landmark: payload.landmark || null,
        country: payload.country || null,
        city: payload.city || null,
        state: payload.state || null,
        zip: payload.zip || null,
        branch_access: Array.from(branchAccessSet) || null,
        organization_id: organizationId,
        register_user_login_id: savedUserLogin.user_id,
        is_department_head: payload.is_department_head || null,
      });

      savedUser = await userRepo.save(newUser);

      // ==============================
      // STEP 5.1: Usage Update
      // ==============================
      if (enableFeatureRestriction) {
        const totalUsersAfterInsert = await userRepo.count({
          where: { organization_id: organizationId, is_deleted: 0 },
        });

        await UsageUtil.updateUsageCountInBothPortals(
          organizationId,
          featureIdForUserCreation,
          totalUsersAfterInsert.toString(),
        );
      }

      // ✅ Build notification data inside transaction (data is available here)
      // but we WON'T send them yet — just collect what's needed
      const creatorUser = await userRepo.findOne({
        where: { user_id: userId },
      });

      notificationData = {
        savedUser,
        creatorUser,
        isInviteFlow,
        forceReset,
        payload,
      };

      // ✅ COMMIT
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // ======================
    // REDIS UPDATE (REUSABLE)
    // ======================

    // ======================
    // REDIS UPDATE AFTER USER CREATION
    // ======================

    await Promise.all([
      this.redisService.delByPattern('organization-users:*'),
      this.redisService.delByPattern('organization-branches:*'),
      this.redisService.delByPattern('organization-deparments:*'),
      this.redisService.delByPattern('organization-designation:*'),
      this.redisService.delByPattern('orgnizationprofile-getcounts:*'),
    ]);

    await Promise.all([
      this.dropdownCache.invalidate(DROPDOWN.USER),
      this.dropdownCache.invalidate(DROPDOWN.DEPARTMENT),
      this.dropdownCache.invalidate(DROPDOWN.DESIGNATION),
    ]);

    // ✅ Transaction done — return response immediately, fire notifications async
    if (notificationData && notificationData.isInviteFlow) {
      this.sendUserInviteNotificationsAsync(notificationData).catch((err) =>
        console.error('Notification error (non-blocking):', err),
      );
    }

    return {
      status: HttpStatus.CREATED,
      message: 'User created successfully',
      data: { user: savedUser },
    };
  }

  /** Signed Set-Password link for a public account id (invite / reset e-mails). */
  private async passwordSetupLink(
    registerUserLoginId: number,
    purpose: 'invite' | 'reset',
  ): Promise<string> {
    const account = await this.registerUser.findOne({
      where: { user_id: Number(registerUserLoginId) },
    });
    if (!account) return `${process.env.CLIENT_ORIGIN_URL}/sign-in`;
    return buildPasswordLink(account, purpose);
  }

  // ✅ Separate private method — runs async after response is returned
  private async sendUserInviteNotificationsAsync(notificationData: {
    savedUser: any;
    creatorUser: any;
    isInviteFlow: boolean;
    forceReset: boolean;
    payload: any;
  }) {
    const { savedUser, creatorUser, isInviteFlow, forceReset, payload } =
      notificationData;

    try {
      const recipients: NotificationRecipient[] = [
        {
          recipient_type: 'user',
          recipient_id: String(savedUser.user_id),
          recipient_email: savedUser.users_business_email,
          recipient_contact: savedUser.phone_number,
        },
      ];

      const EVENT_ID = payload.password && !forceReset ? 9 : 41;

      const contextData = {
        updatedUser: {
          first_name: savedUser.first_name,
          last_name: savedUser.last_name,
          phone_number: savedUser.phone_number,
          created_by: `${creatorUser.first_name} ${creatorUser.last_name}`,
          redirection_link:
            payload.password && !forceReset
              ? `${process.env.CLIENT_ORIGIN_URL}/sign-in`
              : await this.passwordSetupLink(
                  savedUser.register_user_login_id,
                  'invite',
                ),
          users_business_email: savedUser.users_business_email,
          temp_password: payload.password || null,
        },
      };


      await this.notificationHelper.triggerEventNotification({
        eventId: EVENT_ID,
        contextData,
        recipients,
        meta: { trace_id: `USER_CREATE_${savedUser.user_id}` },
      });

    } catch (err) {
      console.error(`Failed notification for user ${savedUser?.user_id}:`, err);
      // ✅ continues — one failure won't block the response
    }
  }

  async reinviteUser(userLoginId: number, requestedBy: number) {

    // Garbage id -> 400; a well-formed id that matches no user -> 404
    if (!Number.isSafeInteger(userLoginId) || userLoginId <= 0) {
      throw new BadRequestException('A valid user id is required');
    }
    const knownUser =
      userLoginId <= 2147483647
        ? await this.dataSource.getRepository(User).findOne({
            where: { user_id: userLoginId },
            select: { user_id: true },
          })
        : null;
    if (!knownUser) {
      throw new NotFoundException('User not found');
    }

    const public_user_id = await this.getPublicUserID(userLoginId);


    if (!public_user_id) {
      throw new NotFoundException('User not found');
    }

    const userLogin = await this.registerUser.findOne({
      where: { user_id: public_user_id },
    });


    if (!userLogin) {
      throw new NotFoundException('User not found');
    }


    if (
      userLogin.passwordSet === true ||
      userLogin.invite_status === InviteStatus.ACCEPTED
    ) {
      throw new BadRequestException('User already accepted invite');
    }

    userLogin.invite_status = InviteStatus.INVITED;
    userLogin.invite_expires_at = new Date(Date.now() + 48 * 60 * 60 * 1000);


    await this.registerUser.save(userLogin);

    const creatorUser = await this.userRepository.findOne({
      where: { user_id: requestedBy },
    });

    // ======================
    // Fire & Forget Notification
    // ======================

    this.sendReinviteNotificationAsync({
      userLogin,
      creatorUser,
    }).catch((err) => console.error('Reinvite notification error:', err));

    // ======================
    // REDIS UPDATE (REUSABLE)
    // ======================
    await this.redisService.delByPattern('organization-users:*');


    return {
      status: HttpStatus.OK,
      message: 'Invitation sent again successfully',
    };
  }

  // ======================
  // Send Reinvite Notification
  // ======================

  private async sendReinviteNotificationAsync(payload: {
    userLogin: any;
    creatorUser: User | null;
  }) {
    try {
      const INVITATION_EVENT_ID = 61;

      const { userLogin, creatorUser } = payload;

      const recipients: NotificationRecipient[] = [
        {
          recipient_type: 'user',
          recipient_id: String(userLogin.user_id),
          recipient_email: userLogin.business_email,
          recipient_contact: userLogin.phone_number,
        },
      ];

      const contextData = {
        updatedUser: {
          first_name: userLogin.first_name,
          last_name: userLogin.last_name,
          phone_number: userLogin.phone_number,

          created_by: creatorUser
            ? `${creatorUser.first_name} ${creatorUser.last_name}`
            : 'System',

          redirection_link: await buildPasswordLink(userLogin, 'invite'),

          users_business_email: userLogin.business_email,
          temp_password: null,
        },
      };

      await this.notificationHelper.triggerEventNotification({
        eventId: INVITATION_EVENT_ID,
        contextData,
        recipients,
        meta: {
          trace_id: `USER_INVITE_${userLogin.user_id}`,
        },
      });

    } catch (err) {
      console.error(
        `[FAILED] Reinvite notification for user ${payload.userLogin.user_id}`,
        err,
      );
    }
  }

  async updateUserManagementData(
    payload: any,
    verifiedOrgId?: number,
    callerRoleId?: number,
  ) {
    const {
      userId: user_id,
      first_name,
      emp_id,
      middle_name,
      last_name,
      phone_number,
      users_business_email,
      role_id,
      department_id,
      designation_id,
      branch_id,
      branch,
      street,
      landmark,
      city,
      state,
      country,
      zip,
      is_active,
      is_department_head,
      branch_access,
    } = payload;

    // console.log("POINT 1:UPDATE USER")

    if (!user_id || !first_name) {
      throw new HttpException(
        {
          status: HttpStatus.BAD_REQUEST,
          message: 'User ID and first name are required',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    // console.log("POINT 2:UPDATE USER")

    const existingUser = await this.userRepository.findOne({
      where: { user_id },
      relations: ['userLogintable'],
    });

    // console.log("POINT 3:UPDATE USER")

    if (!existingUser) {
      throw new HttpException(
        {
          status: HttpStatus.NOT_FOUND,
          message: `User with ID ${user_id} not found`,
        },
        HttpStatus.NOT_FOUND,
      );
    }
    // Promoting someone to Super Admin is refused; an existing Super Admin
    // can still be edited with their role unchanged.
    if (
      role_id !== undefined &&
      Number(role_id) === 1 &&
      existingUser.role_id !== 1
    ) {
      throw new ForbiddenException('Super Admin role cannot be assigned');
    }
    // Whoever can change the Super Admin's e-mail can take over the account
    // with "Forgot password", so only the Super Admin may edit it.
    const isSuperAdmin = existingUser.role_id === SUPER_ADMIN_ROLE_ID;
    if (isSuperAdmin && Number(callerRoleId) !== SUPER_ADMIN_ROLE_ID) {
      throw new ForbiddenException('Only the Super Admin can edit this user');
    }
    if (isSuperAdmin && role_id && Number(role_id) !== SUPER_ADMIN_ROLE_ID) {
      throw new ForbiddenException('The Super Admin role cannot be changed');
    }
    //  console.log("POINT 4:UPDATE USER")
    const existingUserLogin = existingUser.userLogintable;
    if (!existingUserLogin) {
      throw new HttpException(
        {
          status: HttpStatus.NOT_FOUND,
          message: `User login details not found for user ID ${user_id}`,
        },
        HttpStatus.NOT_FOUND,
      );
    }
    // console.log("POINT 5:UPDATE USER")
    if (emp_id) {
      const empIdInUse = await this.userRepository.findOne({
        where: { emp_id: emp_id, user_id: Not(user_id) },
      });
      if (empIdInUse) {
        throw new HttpException(
          {
            status: HttpStatus.CONFLICT,
            message: `Employee ID '${emp_id}' is already in use`,
          },
          HttpStatus.CONFLICT,
        );
      }
    }
    // console.log("POINT 6:UPDATE USER")
    const sanitizedEmail = sanitizeValue2(users_business_email, 'string');
    const sanitizedPhone = sanitizeValue2(phone_number, 'string');

    if (sanitizedEmail) {
      const emailInUsePrivate = await this.userRepository.findOne({
        where: { users_business_email: sanitizedEmail, user_id: Not(user_id) },
      });
      if (emailInUsePrivate) {
        throw new HttpException(
          {
            status: HttpStatus.CONFLICT,
            message: `Email '${sanitizedEmail}' is already in use`,
          },
          HttpStatus.CONFLICT,
        );
      }
    }
    // console.log("POINT 7:UPDATE USER")
    if (sanitizedPhone) {
      const phoneInUsePrivate = await this.userRepository.findOne({
        where: { phone_number: sanitizedPhone, user_id: Not(user_id) },
      });
      if (phoneInUsePrivate) {
        throw new HttpException(
          {
            status: HttpStatus.CONFLICT,
            message: `Phone number '${sanitizedPhone}' is already in use`,
          },
          HttpStatus.CONFLICT,
        );
      }
    }
    // console.log("POINT 8:UPDATE USER")
    const sanitizedBranchId = sanitizeValue2(branch_id, 'number');
    let finalBranchAccess = existingUser.branch_access;

    if (Array.isArray(branch_access)) {
      const branchAccessSet = new Set<number>(
        branch_access
          .map((b) => sanitizeValue2(b, 'number'))
          .filter((b) => b !== null),
      );

      if (sanitizedBranchId) {
        branchAccessSet.add(sanitizedBranchId);
      }

      finalBranchAccess =
        branchAccessSet.size > 0 ? Array.from(branchAccessSet) : null;
    }
    // console.log("POINT 9:UPDATE USER")
    // ==============================
    // Save Profile Image (if provided)
    // ==============================
    let profileImagePath: string | null = existingUser.profile_image || null;

    if (payload.documents?.[0]?.base64) {
      try {
        profileImagePath = await saveUserProfileImageBase64(
          payload.documents[0].base64,
          verifiedOrgId,
        );

      } catch (err) {
        console.error('⚠️ Failed to save profile image:', err.message);
      }
    }
    // console.log("POINT 10:UPDATE USER")
    // ==============================
    // Update user fields
    // ==============================
    Object.assign(existingUser, {
      profile_image: profileImagePath,
      first_name: sanitizeValue2(first_name, 'string'),
      middle_name: sanitizeValue2(middle_name, 'string'),
      last_name: sanitizeValue2(last_name, 'string'),
      users_business_email: sanitizedEmail,
      phone_number: sanitizedPhone,
      role_id: isSuperAdmin
        ? SUPER_ADMIN_ROLE_ID
        : sanitizeValue2(role_id, 'number'),
      department_id: sanitizeValue2(department_id, 'number'),
      designation_id: sanitizeValue2(designation_id, 'number'),
      branches: Array.isArray(branch)
        ? branch.map((b) => sanitizeValue(b, 'number')).filter(Boolean)
        : null,
      branch_id: sanitizedBranchId,
      branch_access: finalBranchAccess,
      street: sanitizeValue2(street, 'string'),
      landmark: sanitizeValue2(landmark, 'string'),
      city: sanitizeValue2(city, 'string'),
      state: sanitizeValue2(state, 'string'),
      country: sanitizeValue2(country, 'string'),
      zip: sanitizeValue2(zip, 'string'),
      is_active: isSuperAdmin ? 1 : sanitizeValue2(is_active, 'boolean'),
      is_department_head: sanitizeValue2(is_department_head, 'boolean'),
      emp_id: sanitizeValue2(emp_id, 'string'),
      updated_at: new Date(),
    });
    // console.log("POINT 11:UPDATE USER",existingUser)
    const updatedUser = await this.userRepository.save(existingUser);

    Object.assign(existingUserLogin, {
      first_name: sanitizeValue2(first_name, 'string'),
      last_name: sanitizeValue2(last_name, 'string'),
      business_email: sanitizedEmail,
      phone_number: sanitizedPhone,
    });

    const updatedUserLogin = await this.registerUser.save(existingUserLogin);
    //  console.log("POINT 12:UPDATE USER")


    // ======================
    // REDIS UPDATE AFTER USER UPDATE
    // ======================

    await Promise.all([
      this.redisService.delByPattern('organization-users:*'),
      this.redisService.delByPattern('organization-branches:*'),
      this.redisService.delByPattern('organization-deparments:*'),
      this.redisService.delByPattern('organization-designation:*'),
      this.redisService.delByPattern('organization-profile:*'),
    ]);

    await Promise.all([this.dropdownCache.invalidate(DROPDOWN.USER)]);

    return {
      status: HttpStatus.OK,
      message: 'User updated successfully',
      data: { user: updatedUser, userLogin: updatedUserLogin },
    };
  }

  async activateUsers(userIds: number[], systemUserId: number) {
    const updated = [];
    const failed = [];

    let activatedUserName: string | null = null;

    for (const id of userIds) {
      try {
        const user = await this.userRepository.findOne({
          where: { user_id: id, is_deleted: 0 },
        });

        if (!user) {
          failed.push({ user_id: id, message: 'User not found or deleted' });
          continue;
        }

        // ✅ capture name ONLY if single
        if (userIds.length === 1) {
          activatedUserName = `${user.first_name}${user.last_name ? ' ' + user.last_name : ''}`;
        }

        user.is_active = 1;
        await this.userRepository.save(user);

        if (user.register_user_login_id) {
          await this.registerUser.update(
            { user_id: user.register_user_login_id },
            { is_active: 1 },
          );
        }

        updated.push({ user_id: id, status: 'activated' });
      } catch (error) {
        failed.push({ user_id: id, message: safeErrorMessage(error) });
      }
    }

    // ✅ MESSAGE LOGIC SAME STYLE AS THE OTHER STATUS CHANGES
    const message =
      userIds.length === 1 && activatedUserName
        ? `"${activatedUserName}" marked as active.`
        : `${updated.length} users marked as active.`;

    // ======================
    // REDIS UPDATE (REUSABLE)
    // ======================
    await this.redisService.delByPattern('organization-users:*');
    await this.redisService.delByPattern('organization-branches:*');
    this.redisService.delByPattern('orgnizationprofile-getcounts:*');
    if (updated.length > 0) {
      await this.dropdownCache.invalidate(DROPDOWN.USER);
    }

    return {
      status: 'success',
      message,
      data: { updated, failed },
    };
  }

  async deactivateUsers(userIds: number[], systemUserId: number) {
    const updated = [];
    const failed = [];

    let deactivatedUserName: string | null = null;
    const USER_DEACTIVATION_EVENT_ID = 35; // your event id

    const updatedUser = await this.userRepository.findOne({
      where: { register_user_login_id: systemUserId },
    });
    for (const id of userIds) {
      try {
        const user = await this.userRepository.findOne({
          where: { user_id: id, is_deleted: 0 },
        });

        if (!user) {
          failed.push({ user_id: id, message: 'User not found or deleted' });
          continue;
        }

        // The organization would be left without anyone who can manage it
        if (user.role_id === SUPER_ADMIN_ROLE_ID) {
          failed.push({
            user_id: id,
            message: 'Super admin user cannot be deactivated',
          });
          continue;
        }

        // ✅ capture name ONLY for single user
        if (userIds.length === 1) {
          deactivatedUserName = `${user.first_name}${user.last_name ? ' ' + user.last_name : ''}`;
        }

        user.is_active = 0;
        await this.userRepository.save(user);

        if (user.register_user_login_id) {
          await this.registerUser.update(
            { user_id: user.register_user_login_id },
            { is_active: 0 },
          );
        }

        updated.push({ user_id: id, status: 'deactivated' });

        /* =========================================
           🔔 USER DEACTIVATION NOTIFICATION
        ========================================= */

        const contextData = {
          updatedUser: {
            first_name: user.first_name,
            last_name: user.last_name,
            user_id:
              `${updatedUser?.first_name ?? ''} ${updatedUser?.last_name ?? ''}`.trim(),
          },
        };

        const recipients: NotificationRecipient[] = [];

        // send to admin who performed action
        if (user?.users_business_email) {
          recipients.push({
            recipient_type: 'user',
            recipient_id: String(user.user_id),
            recipient_email: user.users_business_email,
          });
        }

        // Non-blocking : the billing service makes
        // 3 HTTP calls per user, and a failure there must not report an
        // already-deactivated user as failed.
        setImmediate(() => {
          this.notificationHelper
            .triggerEventNotification({
              eventId: USER_DEACTIVATION_EVENT_ID,
              contextData,
              recipients,
              meta: {
                trace_id: `user-${user.user_id}`,
              },
            })
            .catch((err) => console.error('User deactivation notification failed:', err));
        });

      } catch (error) {
        failed.push({ user_id: id, message: safeErrorMessage(error) });
      }
    }

    if (updated.length > 0) {
      // Once per request instead of once per user (KEYS scans all of Redis).
      await this.redisService.delByPattern('organization-users:*');
      await this.redisService.delByPattern('organization-branches:*');
      this.redisService.delByPattern('orgnizationprofile-getcounts:*');
      await this.dropdownCache.invalidate(DROPDOWN.USER);
    }

    // ✅ SAME TOASTER STYLE AS EVERYWHERE ELSE
    const message =
      userIds.length === 1 && deactivatedUserName
        ? ` User "${deactivatedUserName}" marked as inactive `
        : `${updated.length} users marked as inactive`;

    return {
      status: 'success',
      message,
      data: { updated, failed },
    };
  }

  async deleteUserManagementData(userIds: number[], orgId: number) {
    // Validate user IDs
    if (!Array.isArray(userIds) || userIds.length === 0) {
      throw new HttpException(
        {
          status: HttpStatus.BAD_REQUEST,
          message: 'No user IDs provided',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const deletedUsers: any[] = [];
    const failedUsers: any[] = [];

    let deletedUserName: string | null = null;

    // Process delete users
    for (const user_id of userIds) {
      try {
        // Find existing user
        const existingUser = await this.userRepository.findOne({
          where: { user_id },
        });

        // console.log("deleteUserManagementData:existingUser ", existingUser)
        // exit()

        // Handle user not found
        if (!existingUser) {
          failedUsers.push({
            user_id,
            message: `User with ID ${user_id} not found`,
          });

          continue;
        }

        // Already deleted: report as failed so repeat calls do not re-delete
        // or decrement the billing usage counter again
        if (existingUser.is_deleted === 1) {
          failedUsers.push({
            user_id,
            message: `User with ID ${user_id} is already deleted`,
          });
          continue;
        }

        // Prevent super admin delete
        if (existingUser.role_id === 1) {
          console.warn(`Super admin delete blocked for user ${user_id}`);

          failedUsers.push({
            user_id,
            message: 'Super admin user cannot be deleted',
          });

          continue;
        }

        //  exit()

        // Capture username for single delete
        if (userIds.length === 1) {
          deletedUserName = `${existingUser.first_name}${
            existingUser.last_name ? ' ' + existingUser.last_name : ''
          }`;
        }

        // Soft delete user
        existingUser.is_active = 0;
        existingUser.is_deleted = 1;
        existingUser.updated_at = new Date();

        await this.userRepository.save(existingUser);

        // =======================
        // REDIS UPDATE (REUSABLE)
        // =======================
        await this.redisService.delByPattern('organization-users:*');
        await this.redisService.delByPattern('organization-branches:*');
        this.redisService.delByPattern('orgnizationprofile-getcounts:*');

        // Find user login
        const existingUserLogin = await this.dataSource
          .getRepository(RegisterUserLogin)
          .findOne({
            where: { user_id: existingUser.register_user_login_id },
          });

        // Soft delete login
        if (existingUserLogin) {
          existingUserLogin.is_active = 0;
          existingUserLogin.is_deleted = 1;

          await this.dataSource
            .getRepository(RegisterUserLogin)
            .save(existingUserLogin);
        }

        // Store deleted user
        deletedUsers.push({
          user_id,
          message: `User with ID ${user_id} deleted successfully`,
        });
      } catch (error) {
        // Handle delete failure
        failedUsers.push({
          user_id,
          message: `Error deleting user ${user_id}: ${safeErrorMessage(error)}`,
        });
      }
    }

    // Recalculate total users
    const totalUsers = await this.userRepository.count({
      where: {
        organization_id: orgId,
        is_deleted: 0,
      },
    });

    await this.organizationService.recordMetric('total_users', totalUsers);

    // Check feature restriction
    const enableFeatureRestriction =
      process.env.ENABLE_FEATURE_RESTRICTION === 'true';

    const featureIdForUserCreation = userLimitFeatureId();

    // Update usage count
    if (enableFeatureRestriction && deletedUsers.length > 0) {
      try {
        const decrementCount = deletedUsers.length;

        await UsageUtil.updateUsageCountInBothPortals(
          orgId,
          featureIdForUserCreation,
          `decrement:${decrementCount}`,
        );

      } catch (updateError) {
        // Handle usage update error
        console.error(
          '⚠️ Failed to decrement user usage count:',
          updateError.message,
        );
      }
    }

    if (deletedUsers.length > 0) {
      await this.dropdownCache.invalidate(DROPDOWN.USER);
    }

    // Prepare response message
    const message =
      userIds.length === 1 && deletedUserName
        ? `"${deletedUserName}" deleted successfully`
        : `${deletedUsers.length} users deleted successfully`;

    // Return response
    return {
      status: HttpStatus.OK,
      message,
      data: {
        totalDeleted: deletedUsers.length,
        totalFailed: failedUsers.length,
        deleted: deletedUsers,
        failed: failedUsers,
      },
    };
  }
}
