import { branchLimitFeatureId } from 'src/common/config/billing-product';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Request } from 'express';
import { EntityManager, Brackets, DataSource, Repository } from 'typeorm';
import * as XlsxPopulate from 'xlsx-populate';
import { applyBranchFilter } from 'src/branch-access/branch-access';
import { currentTenantSchema } from 'src/common/context/request-context.service';
import { decrypt } from 'src/common/encryption_decryption/crypto-utils';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
import { formatExcelTable } from 'src/common/excel/excel-export-formatting';
import { ListViewDtoForExcleExport } from 'src/common/listviewDTO/list-view-export-excle.dto copy';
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
  statusSortOrder,
} from 'src/common/pagination/keyset-pagination';
import { DropdownCacheService } from 'src/common/redis/dropdown-cache.service';
import { DROPDOWN } from 'src/common/redis/dropdown-entities';
import { RedisService } from 'src/common/redis/redis.service';
import { RestrictionUtil } from 'src/common/restriction/restriction-util';
import { invalidateAllTenantUserContexts } from 'src/common/session/session-context';
import { UsageUtil } from 'src/common/usage/usage-util';
import { escapeLike } from 'src/common/utils/like';
import { assertColumn } from 'src/common/utils/safe-column';
import { buildListCacheKey } from 'src/utils/cache-service-helper';
import { Branch } from '../entity/branches.entity';
import { User } from '../entity/organizational-user.entity';
import { OrganizationService } from '../organizational-profile.service';
import {
  branchScopeKey,
  sanitize,
  sanitizeValue,
  saveUserProfileImageBase64,
  scopeIntegers,
} from '../profile-helpers';
import { Pincodes } from '../public_schema_entity/pincode.entity';
import { OrganizationUserService } from './organization-user.service';

/** Branches: list, create, edit, delete, import and export. */
@Injectable()
export class BranchService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly notificationHelper: NotificationHelper,
    private readonly dropdownCache: DropdownCacheService,
    private readonly organizationService: OrganizationService,
    private readonly userService: OrganizationUserService,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(Branch)
    private readonly branchRepository: Repository<Branch>,

    @InjectRepository(Pincodes)
    private readonly pincodesRepository: Repository<Pincodes>,
  ) {}

  /** Number of active users per branch; branches without any are left out. */
  private async countActiveUsersByBranch(
    branchIds: number[],
    manager: EntityManager = this.dataSource.manager,
  ): Promise<Map<number, number>> {
    if (!branchIds.length) return new Map();
    const rows = await manager
      .createQueryBuilder(User, 'user')
      .select('user.branch_id', 'branch_id')
      .addSelect('COUNT(*)', 'user_count')
      .where('user.branch_id IN (:...branchIds)', { branchIds })
      .andWhere('user.is_active = 1')
      .andWhere('user.is_deleted = 0')
      .groupBy('user.branch_id')
      .getRawMany();
    return new Map(
      rows.map((r: any) => [Number(r.branch_id), Number(r.user_count)]),
    );
  }

  private branchInUseMessage(name: string, users: number, action: string) {
    return `Branch "${name}" has ${users} active user(s) and cannot be ${action}. Move the users to another branch first.`;
  }

  /** Tells the list which branches the user may deactivate or delete. */
  private async addInUseFlags<T extends { branch_id: number }>(rows: T[]) {
    const inUse = await this.countActiveUsersByBranch(
      rows.map((r) => r.branch_id),
    );
    return rows.map((r) => ({
      ...r,
      canDeactivate: !inUse.has(r.branch_id),
      canDelete: !inUse.has(r.branch_id),
    }));
  }

  /** By-id guard for branches. Throws NotFoundException for any id outside scope. */
  assertBranchesWithinScope(
    branchIdsToCheck: number[],
    branchIds: number[] = [],
  ): void {
    const scope = scopeIntegers(branchIds);
    if (!scope.length) return;
    const allowed = new Set(scope);
    if ((branchIdsToCheck || []).some((id) => !allowed.has(Number(id)))) {
      throw new NotFoundException('Branch not found');
    }
  }

  async resolveBranchBulkSelectionIds(
    dto: any,
    branchIds: number[] = [],
  ): Promise<number[]> {
    if (!dto?.isSelectAll) {
      const ids = Array.isArray(dto?.branchIds)
        ? dto.branchIds
        : Array.isArray(dto?.ids)
          ? dto.ids
          : [];
      const explicitIds = ids
        .map(Number)
        .filter((id: number) => !Number.isNaN(id));
      this.assertBranchesWithinScope(explicitIds, branchIds);
      return explicitIds;
    }

    const qb = this.branchRepository
      .createQueryBuilder('branch')
      .select('branch.branch_id', 'branch_id')
      .where('branch.is_deleted = 0');

    const searchArray = Array.isArray(dto?.search) ? dto.search : [];
    searchArray.forEach((s: any, index: number) => {
      if (!s?.values?.length) return;
      const value = s.values.join(' ');
      if (!value) return;
      qb.andWhere(
        `(
          branch.branch_name ILIKE :s${index}
          OR branch.branch_code ILIKE :s${index}
          OR branch.city ILIKE :s${index}
          OR branch.state ILIKE :s${index}
          OR branch.country ILIKE :s${index}
          OR branch.branch_email ILIKE :s${index}
          OR CAST(branch.branch_id AS TEXT) ILIKE :s${index}
        )`,
        { [`s${index}`]: `%${escapeLike(value)}%` },
      );
    });

    const filters = Array.isArray(dto?.filters) ? dto.filters : [];
    for (const f of filters) {
      if (!f?.values?.length) continue;
      const cleaned = f.values
        .map((v: any) => String(v))
        .filter((v: string) => v.toLowerCase() !== 'all' && v !== 'NaN');
      if (!cleaned.length) continue;

      if (f.column === 'is_active') {
        qb.andWhere('branch.is_active IN (:...is_active)', {
          is_active: cleaned.map(Number),
        });
      }
    }

    if (branchIds.length) {
      qb.andWhere('branch.branch_id IN (:...branchIds)', { branchIds });
    }

    const excludeIds = Array.isArray(dto?.excludeIds)
      ? dto.excludeIds.map(Number).filter((id: number) => !Number.isNaN(id))
      : [];
    if (excludeIds.length) {
      qb.andWhere('branch.branch_id NOT IN (:...excludeIds)', { excludeIds });
    }

    const rows = await qb.getRawMany();
    return rows.map((r: any) => Number(r.branch_id));
  }

  async checkActiveHeadBranchExists(schema?: string, req?: Request) {
    let fullSchemaName = schema || 'public';

    if ((!schema || schema === 'public') && req) {
      const cookieSchema = req.cookies?.['x-organization-schema'];
      if (cookieSchema) {
        try {
          const decrypted = decrypt(cookieSchema);
          if (decrypted) fullSchemaName = `org_${decrypted}`;
        } catch (e) {
          console.error(
            'Error decrypting schema for head branch check:',
            e.message,
          );
        }
      }
    }

    const rows = await this.dataSource.query(
      `SELECT branch_id, branch_name, branch_code
       FROM ${fullSchemaName}.branches
       WHERE occupancy_type_code = 'head_office'
         AND is_active = 1
         AND is_deleted = 0
       LIMIT 1`,
    );

    return {
      success: true,
      hasActiveHeadBranch: rows.length > 0,
      headBranch: rows.length > 0 ? rows[0] : null,
    };
  }

  private assertValidBranchPayload(payload: any) {
    const problems: string[] = [];
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    const name = payload.branch_name;
    if (typeof name !== 'string' || !name.trim()) {
      problems.push('branch_name is required');
    } else if (name.trim().length > 255) {
      problems.push('branch_name must be at most 255 characters');
    }
    const email = payload.branch_email;
    if (
      email !== undefined &&
      email !== null &&
      email !== '' &&
      (typeof email !== 'string' ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
    ) {
      problems.push('branch_email is not a valid email address');
    }
    for (const k of ['contact_number', 'alternative_contact_number']) {
      const v = payload[k];
      if (
        v !== undefined &&
        v !== null &&
        v !== '' &&
        !/^[0-9+()\-\s]{5,20}$/.test(String(v))
      ) {
        problems.push(`${k} is not a valid phone number`);
      }
    }
    if (problems.length) throw new BadRequestException(problems.join('; '));
  }

  async createBranch(
    payload: any,
    organizationId: number,
    createdBy: number,
    req?: Request,
  ) {
    // Input check first: there is no global ValidationPipe, so bad payloads
    // used to be saved (201) or fail deep inside the transaction.
    this.assertValidBranchPayload(payload);

    const verifiedOrgId = (req as any)?.authContext?.organizationId;

    const userId = await this.userService.getUserByPublicID(createdBy);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();

    const schemaName = req?.cookies['x-organization-schema'];
    let fullSchemaName = 'public';

    if (schemaName) {
      try {
        const decryptedSchemaName = decrypt(schemaName);
        if (decryptedSchemaName) fullSchemaName = `org_${decryptedSchemaName}`;
      } catch (error) {
        console.error('Error decrypting schema name:', error.message);
      }
    }


    const featureIdForBranchCreation = branchLimitFeatureId();
    const enableFeatureRestriction =
      process.env.ENABLE_FEATURE_RESTRICTION === 'true';

    let maxBranches: number | null = null;
    let totalBranches = 0;

    // ── Restriction Check ─────────────────────────────────────────
    if (enableFeatureRestriction) {

      const { assetRestriction, billingRestriction } =
        await RestrictionUtil.checkRestrictionAndLimitation(
          organizationId,
          featureIdForBranchCreation,
        );


      if (billingRestriction?.value) {
        maxBranches = Number(billingRestriction.value);
      } else if (assetRestriction?.overrideValue) {
        maxBranches = Number(assetRestriction.overrideValue);
      }


      if (maxBranches !== null && !isNaN(maxBranches)) {
        const countResult = await queryRunner.manager.query(
          `SELECT COUNT(*) FROM ${fullSchemaName}.branches WHERE is_deleted = 0`,
        );
        totalBranches = Number(countResult[0].count);


        if (totalBranches >= maxBranches) {
          throw new HttpException(
            `🚫 Branch creation limit reached — you can only create up to ${maxBranches} branches.`,
            HttpStatus.FORBIDDEN,
          );
        }
      }
    }

    await queryRunner.startTransaction();

    // Tracks whether COMMIT already ran, so the catch below never tries to roll
    // back a committed transaction (which throws "transaction not started" and
    // masks the real error).
    let committed = false;

    try {
      // ── Pin the tenant schema to THIS transaction's connection ──────────
      // `queryRunner.manager.save(Branch)` below writes to the UNQUALIFIED
      // `branches` table (@Entity('branches')), so it resolves via search_path.
      // SetSchemaMiddleware applies `SET search_path` through dataSource.query(),
      // which borrows a pooled connection and returns it — this QueryRunner holds
      // a different connection that may never have received it (or may still be
      // carrying ANOTHER tenant's search_path, which would silently insert the
      // branch into the wrong org's schema).
      //
      // `SET LOCAL` scopes the setting to this transaction; Postgres resets it on
      // COMMIT/ROLLBACK, so the connection returns to the pool clean and cannot
      // leak this tenant to the next request. (A plain `SET search_path` here
      // would fix the insert but cause exactly that leak.)
      if (!/^org_[A-Za-z0-9_]+$/.test(fullSchemaName)) {
        throw new HttpException(
          {
            status: HttpStatus.BAD_REQUEST,
            message:
              'Organization schema could not be resolved for this request',
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      await queryRunner.query(`SET LOCAL search_path TO ${fullSchemaName}`);


      // ── Fetch user once — used for the branch notification ─────────
      const userRows = await queryRunner.manager.query(
        `SELECT * FROM ${fullSchemaName}.users WHERE user_id = $1`,
        [userId],
      );
      const user = userRows[0];

      // ── Existing branch name check ────────────────────────────────
      const existingBranch = await queryRunner.manager.query(
        `SELECT branch_id FROM ${fullSchemaName}.branches
       WHERE LOWER(BTRIM(branch_name)) = LOWER($1) AND is_deleted = 0 LIMIT 1`,
        [payload.branch_name?.trim()],
      );

      if (existingBranch.length > 0) {
        throw new ConflictException(
          `Branch name '${payload.branch_name}' already exists.`,
        );
      }

      // Reuse the soft-deleted row when a branch name is created again. Some
      // tenant databases have a unique constraint on branch_name that includes
      // deleted rows, and retaining the row also preserves its existing ID and
      // branch code for historical references.
      const deletedBranchRows = await queryRunner.manager.query(
        `SELECT branch_id, branch_code FROM ${fullSchemaName}.branches
         WHERE LOWER(BTRIM(branch_name)) = LOWER($1)
           AND is_deleted = 1
         ORDER BY branch_id DESC
         LIMIT 1
         FOR UPDATE`,
        [payload.branch_name?.trim()],
      );
      const deletedBranch = deletedBranchRows[0] ?? null;

      // ── Head Branch validation & determination ────────────────────
      const isHeadBranch =
        payload.is_head_branch === true ||
        payload.is_head_branch === 'true' ||
        payload.occupancy_type?.trim() === 'head_office';

      if (isHeadBranch) {
        await queryRunner.manager.query(
          `CREATE UNIQUE INDEX IF NOT EXISTS uq_active_head_office
           ON ${fullSchemaName}.branches (occupancy_type_code)
           WHERE occupancy_type_code = 'head_office' AND is_active = 1 AND is_deleted = 0`,
        );

        const existingHeadBranch = await queryRunner.manager.query(
          `SELECT branch_id, branch_name FROM ${fullSchemaName}.branches
           WHERE occupancy_type_code = 'head_office'
             AND is_active = 1
             AND is_deleted = 0
           LIMIT 1`,
        );

        if (existingHeadBranch.length > 0) {
          throw new ConflictException(
            `An active Head Branch ('${existingHeadBranch[0].branch_name}') already exists for this organization.`,
          );
        }

        // Standardize occupancy_type on payload so it is stored as head_office
        payload.occupancy_type = 'head_office';
      }

      const lastCountResult = await queryRunner.manager.query(
        `SELECT COUNT(*) FROM ${fullSchemaName}.branches`,
      );
      const lastCount = Number(lastCountResult[0].count);
      const branchCode = `BR-${String(lastCount + 1).padStart(3, '0')}`;


      // ── Create and save branch ────────────────────────────────────
      const newBranch = queryRunner.manager.create(Branch, {
        ...(deletedBranch
          ? { branch_id: Number(deletedBranch.branch_id) }
          : {}),
        branch_code: deletedBranch?.branch_code || branchCode,
        branch_name: payload.branch_name,
        contact_number: sanitize(payload.contact_number),
        branch_email: sanitize(payload.branch_email),
        branch_street: sanitize(payload.branch_street),
        branch_landmark: sanitize(payload.branch_landmark),
        city: sanitize(payload.city),
        state: sanitize(payload.state),
        pincode: sanitize(payload.pincode),
        country: sanitize(payload.country),
        city_id: sanitize(payload.city_id),
        country_id: sanitize(payload.country_id),
        gst_no: sanitize(payload.gstNo),
        alternative_contact_number: sanitize(
          payload.alternative_contact_number,
        ),
        occupancy_type_code: isHeadBranch
          ? 'head_office'
          : payload.occupancy_type?.trim() || null,
        established_date: sanitize(payload.established_date) ?? new Date(),
        created_by: userId ?? null,
        is_active: 1,
        is_deleted: 0,
      });

      const savedBranch = await queryRunner.manager.save(newBranch);


      // ── Super admin branch_id update ──────────────────────────────
      // Copied exactly from old working code (doc 14)
      try {
        const result = await queryRunner.manager.query(
          `UPDATE ${fullSchemaName}.users
         SET branch_id = (
           SELECT b.branch_id
           FROM ${fullSchemaName}.branches b
           WHERE b.is_active = 1 AND b.is_deleted = 0
           ORDER BY b.branch_id ASC
           LIMIT 1
         )
         WHERE role_id = 1
           AND is_deleted = 0
           AND is_active = 1
           AND branch_id IS NULL`,
        );
      } catch (error) {
        console.error(
          '⚠️ Error updating super admin branch_id:',
          error.message,
        );
      }

      // ── branch_access update ──────────────────────────────────────
      // Copied exactly from old working code (doc 14)
      // Branch list / every branch-scoped query filters by the user's
      // branch_access, so a new branch must be granted to every Super Admin
      // and to the user who created it — previously only user_id = 1 got it,
      // so any other admin never saw the branch they had just added.
      // An empty / NULL branch_access means "all branches": leave it alone
      // (appending would shrink that user to just this one branch).
      try {
        await queryRunner.manager.query(
          `UPDATE ${fullSchemaName}.users
              SET branch_access = array_append(branch_access, $1::int)
            WHERE is_deleted = 0
              AND (role_id = 1 OR user_id = $2)
              AND COALESCE(cardinality(branch_access), 0) > 0
              AND NOT ($1::int = ANY(branch_access))`,
          [savedBranch.branch_id, Number(userId) || 0],
        );
      } catch (err) {
        console.error(
          '⚠️ Failed to update branch_access for user_id=1:',
          err.message,
        );
      }

      // ── Profile image ─────────────────────────────────────────────
      // Copied exactly from old working code (doc 14)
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

      // ── Usage count update ────────────────────────────────────────
      if (enableFeatureRestriction) {
        const countResult = await queryRunner.manager.query(
          `SELECT COUNT(*) FROM ${fullSchemaName}.branches WHERE is_deleted = 0`,
        );
        totalBranches = Number(countResult[0].count);

        try {
          await UsageUtil.updateUsageCountInBothPortals(
            organizationId,
            featureIdForBranchCreation,
            totalBranches.toString(),
          );
        } catch (updateError) {
          console.error(
            '⚠️ Failed to update usage count:',
            updateError.message,
          );
        }
      }

      // ── Branch creation notification ──────────────────────────────
      // Copied exactly from old working code (doc 14)
      // user already fetched at top — no extra DB call needed
      const BRANCH_CREATED_EVENT_ID = 13;

      try {
        const contextData = {
          branch: { ...savedBranch },
        };

        const recipients: NotificationRecipient[] = [];

        if (user?.users_business_email) {
          recipients.push({
            recipient_type: 'user',
            recipient_id: String(user.user_id),
            recipient_email: user.users_business_email,
          });
        }

        await this.notificationHelper.triggerEventNotification({
          eventId: BRANCH_CREATED_EVENT_ID,
          contextData,
          recipients,
          meta: { trace_id: savedBranch.branch_code },
        });

      } catch (err) {
        console.error('⚠️ Failed to send branch notification:', err.message);
      }

      await queryRunner.commitTransaction();
      committed = true;

      // =========
      // UPDATE REDIS (REUSABLE)
      // ============
      // Post-commit side effects. The branch is already durably saved, so nothing
      // here may fail the request — previously an error in this block fell into
      // the catch below, which called rollbackTransaction() on an ALREADY
      // COMMITTED transaction. That secondary error then replaced the original
      // one, producing a generic 500 while the branch existed in the database.
      try {
        // branch_access changed above — drop the per-session context cache
        // (15 s) so the very next list request already includes the branch.
        invalidateAllTenantUserContexts();
        await this.redisService.delByPattern('organization-branches:*');
        await this.redisService.delByPattern('organization-branches-count:*');
        await this.redisService.delByPattern('orgnizationprofile-getcounts:*');
        await this.dropdownCache.invalidate(DROPDOWN.BRANCH);
      } catch (cacheErr) {
        console.error(
          '⚠️ Branch saved, but post-commit cache invalidation failed:',
          cacheErr?.message ?? cacheErr,
        );
      }

      return savedBranch;
    } catch (error) {
      // Only roll back if we never reached COMMIT.
      if (!committed) {
        try {
          await queryRunner.rollbackTransaction();
        } catch (rollbackErr) {
          console.error(
            '⚠️ Rollback failed:',
            rollbackErr?.message ?? rollbackErr,
          );
        }
      }
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async getBranchById(branch_id: number, req?: Request) {
    if (!branch_id) throw new BadRequestException('Branch ID is required');

    const schemaName = req?.cookies['x-organization-schema'];
    let fullSchemaName = 'public';

    if (schemaName) {
      try {
        const decrypted = decrypt(schemaName);
        if (decrypted) fullSchemaName = `org_${decrypted}`;
      } catch (err) {
        console.error('Schema decrypt error:', err.message);
      }
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();

    try {
      await queryRunner.query(`SET search_path TO ${fullSchemaName}`);

      const branch = await queryRunner.manager.findOne(Branch, {
        where: { branch_id, is_deleted: 0 },
      });

      if (!branch) throw new NotFoundException(`Branch with ID ${branch_id} not found`);

      const occupancy_type = branch.occupancy_type_code ?? null;

      // ── Base response ──────────────────────────────────────────────
      const response: any = {
        branch_name: branch.branch_name,
        contact_number: branch.contact_number,
        branch_email: branch.branch_email,
        branch_street: branch.branch_street,
        branch_landmark: branch.branch_landmark,
        city: branch.city,
        state: branch.state,
        pincode: branch.pincode,
        country: branch.country,
        is_active: branch.is_active,
        occupancy_type,
      };

      return response;
    } finally {
      await queryRunner.release();
    }
  }

  // IN USE

  async updateBranch1(
    branchId: number,
    payload: any,
    organizationId: number,
    updatedBy: number,
    req?: Request,
  ) {
    if (!branchId) throw new BadRequestException('Branch ID is required');

    const userId = await this.userService.getUserByPublicID(updatedBy);

    const schemaName = req?.cookies['x-organization-schema'];
    let fullSchemaName = 'public';

    if (schemaName) {
      try {
        const decrypted = decrypt(schemaName);
        if (decrypted) fullSchemaName = `org_${decrypted}`;
      } catch (err) {
        console.error('Schema decrypt error:', err.message);
      }
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      await queryRunner.query(`SET search_path TO ${fullSchemaName}`);

      // ── Step 1: Load branch ────────────────────────────────────────
      const branch = await queryRunner.manager.findOne(Branch, {
        where: { branch_id: branchId, is_deleted: 0 },
      });
      if (!branch) throw new NotFoundException(`Branch with ID ${branchId} not found`);

      // ── Step 2: Duplicate name check ───────────────────────────────
      if (payload.branch_name?.trim()) {
        const duplicate = await queryRunner.manager.findOne(Branch, {
          where: { branch_name: payload.branch_name.trim(), is_deleted: 0 },
        });
        if (duplicate && duplicate.branch_id !== branchId) {
          throw new ConflictException(
            `Branch name '${payload.branch_name}' already exists.`,
          );
        }
      }

      // ── Step 3: Occupancy type / Head branch designation check ─────
      const isDesignatingHeadBranch =
        payload.is_head_branch === true ||
        payload.is_head_branch === 'true' ||
        payload.occupancy_type?.trim() === 'head_office';

      let occupancy_type = branch.occupancy_type_code;

      if (isDesignatingHeadBranch) {
        // Concurrency check: Ensure no other branch is an active Head Branch
        const otherHeadBranch = await queryRunner.manager.query(
          `SELECT branch_id, branch_name FROM ${fullSchemaName}.branches
           WHERE occupancy_type_code = 'head_office'
             AND branch_id != $1
             AND is_active = 1
             AND is_deleted = 0
           LIMIT 1`,
          [branchId],
        );

        if (otherHeadBranch.length > 0) {
          throw new ConflictException(
            `Another active Head Branch ('${otherHeadBranch[0].branch_name}') already exists for this organization.`,
          );
        }

        occupancy_type = 'head_office';
      } else if (payload.occupancy_type?.trim()) {
        occupancy_type = payload.occupancy_type.trim();
      }

      // ── Step 4: Update core branch fields ─────────────────────────
      branch.branch_name =
        sanitizeValue(payload.branch_name, 'string') ?? branch.branch_name;
      branch.contact_number =
        sanitizeValue(payload.contact_number, 'string') ??
        branch.contact_number;
      branch.branch_email = payload.branch_email ?? branch.branch_email;
      branch.branch_street = payload.branch_street ?? branch.branch_street;
      branch.branch_landmark =
        payload.branch_landmark ?? branch.branch_landmark;
      branch.city = sanitize(payload.city) ?? branch.city;
      branch.state = payload.state ?? branch.state;
      branch.pincode =
        sanitizeValue(payload.pincode, 'number') ?? branch.pincode;
      branch.country =
        sanitizeValue(payload.country, 'string') ?? branch.country;
      branch.occupancy_type_code = occupancy_type;

      if (payload.is_active !== undefined) {
        const isActive = payload.is_active ? 1 : 0;
        // Same rule as deactivateBranches, so an edit is not a way around it.
        if (branch.is_active === 1 && isActive === 0) {
          const inUse = await this.countActiveUsersByBranch(
            [branchId].map(Number),
            queryRunner.manager,
          );
          const activeUsers = inUse.get(Number(branchId));
          if (activeUsers) {
            throw new BadRequestException(
              this.branchInUseMessage(
                branch.branch_name,
                activeUsers,
                'deactivated',
              ),
            );
          }
        }
        branch.is_active = isActive;
      }

      const savedBranch = await queryRunner.manager.save(branch);

      await queryRunner.commitTransaction();

      // =========
      // UPDATE REDIS (REUSABLE)
      // ============
      await this.redisService.delByPattern('organization-branches:*');
      await this.redisService.delByPattern('organization-branches-count:*');
      await this.dropdownCache.invalidate(DROPDOWN.BRANCH);

      return {
        ...savedBranch,
        message: 'Branch updated successfully',
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async deleteBranchById(
    branchIds: number[],
    organizationId: number,
    req?: Request,
  ) {
    if (!Array.isArray(branchIds) || branchIds.length === 0) {
      throw new HttpException(
        { status: HttpStatus.BAD_REQUEST, message: 'No Branch IDs provided' },
        HttpStatus.BAD_REQUEST,
      );
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();

    const schemaName = req?.cookies['x-organization-schema'];
    let fullSchemaName = 'public';

    if (schemaName) {
      try {
        const decryptedSchemaName = decrypt(schemaName);
        if (decryptedSchemaName) {
          fullSchemaName = `org_${decryptedSchemaName}`;
        }
      } catch (err) {
        console.error('Schema decrypt error:', err.message);
      }
    }

    await queryRunner.startTransaction();

    const deletedBranches: any[] = [];
    const failedBranches: any[] = [];

    try {
      // ✅ schema support
      await queryRunner.query(`SET search_path TO ${fullSchemaName};`);

      const inUse = await this.countActiveUsersByBranch(
        branchIds.map(Number),
        queryRunner.manager,
      );

      for (const branch_id of branchIds) {
        try {
          // =========================
          // STEP 1: Check branch exists
          // =========================
          const existingBranch = await queryRunner.manager.findOne(Branch, {
            where: { branch_id },
          });

          if (!existingBranch) {
            failedBranches.push({
              branch_id,
              message: `Branch with ID ${branch_id} not found`,
            });
            continue;
          }

          const activeUsers = inUse.get(Number(branch_id));
          if (activeUsers) {
            failedBranches.push({
              branch_id,
              message: this.branchInUseMessage(
                existingBranch.branch_name,
                activeUsers,
                'deleted',
              ),
            });
            continue;
          }

          // =========================
          // STEP 2: Soft delete branch
          // =========================
          existingBranch.is_active = 0;
          existingBranch.is_deleted = 1;
          existingBranch.updated_at = new Date();

          await queryRunner.manager.save(existingBranch);

          deletedBranches.push({
            branch_id,
            message: `Branch with ID ${branch_id} deactivated and deleted.`,
          });
        } catch (error) {
          failedBranches.push({
            branch_id,
            message: `Error deleting branch ${branch_id}: ${safeErrorMessage(error)}`,
          });
        }
      }

      // =========================
      // STEP 3: Metrics
      // =========================
      const totalBranches = await queryRunner.manager.count(Branch, {
        where: { is_deleted: 0 },
      });

      // await this.organizationService.recordMetric('total_branches', totalBranches);

      // =========================
      // STEP 4: Usage update
      // =========================
      const enableFeatureRestriction =
        process.env.ENABLE_FEATURE_RESTRICTION === 'true';
      const featureIdForBranchCreation = branchLimitFeatureId();

      if (enableFeatureRestriction && deletedBranches.length > 0) {
        try {
          const decrementCount = deletedBranches.length;

          await UsageUtil.updateUsageCountInBothPortals(
            organizationId,
            featureIdForBranchCreation,
            `decrement:${decrementCount}`,
          );

        } catch (updateError) {
          console.error(
            '⚠️ Failed to decrement usage count:',
            updateError.message,
          );
        }
      }

      await queryRunner.commitTransaction();

      // =========
      // UPDATE REDIS (REUSABLE)
      // ============
      await this.redisService.delByPattern('organization-branches:*');
      await this.redisService.delByPattern('organization-branches-count:*');
      await this.redisService.delByPattern('orgnizationprofile-getcounts:*');
      await this.dropdownCache.invalidate(DROPDOWN.BRANCH);

      if (deletedBranches.length > 0) {
        await this.dropdownCache.invalidateMany([
          DROPDOWN.BRANCH,
          DROPDOWN.USER,
        ]);
      }

      return {
        success: true,
        totalDeleted: deletedBranches.length,
        totalFailed: failedBranches.length,
        deleted: deletedBranches,
        failed: failedBranches,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async activateBranches(branchIds: number[], systemUserId: number) {
    const results: {
      id: number;
      status: 'success' | 'failed';
      message?: string;
      name?: string;
    }[] = [];

    const branchesToActivate: any[] = [];

    for (const id of branchIds) {
      const branch = await this.branchRepository.findOne({
        where: { branch_id: id, is_deleted: 0 },
      });

      if (!branch) {
        results.push({
          id,
          status: 'failed',
          message: `Branch with ID ${id} not found`,
          name: `ID ${id}`,
        });
        continue;
      }

      if (branch.is_active === 1) {
        results.push({
          id,
          status: 'failed',
          message: 'Branch is already active.',
          name: branch.branch_name,
        });
        continue;
      }

      branchesToActivate.push(branch);

      results.push({
        id,
        status: 'success',
        name: branch.branch_name,
      });
    }

    // DB update
    if (branchesToActivate.length > 0) {
      await this.branchRepository
        .createQueryBuilder()
        .update()
        .set({ is_active: 1 })
        .where('branch_id IN (:...ids)', {
          ids: branchesToActivate.map((b) => b.branch_id),
        })
        .execute();
    }

    // Build message EXACTLY like category pattern
    const successful = results.filter((r) => r.status === 'success');

    let message = '';

    if (successful.length === 1) {
      message = `Branch ${successful[0].name} marked as active.`;
    } else if (successful.length > 1) {
      message = `${successful.length} branches marked as active.`;
    } else {
      message = 'No branches were marked as active.';
    }

    // =========
    // UPDATE REDIS (REUSABLE)
    // ============
    await this.redisService.delByPattern('organization-branches:*');
    await this.redisService.delByPattern('organization-branches-count:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

    if (branchesToActivate.length > 0) {
      await this.dropdownCache.invalidate(DROPDOWN.BRANCH);
    }

    return {
      success: successful.length > 0,
      message,
      details: results,
    };
  }

  async deactivateBranches(branchIds: number[], systemUserId: number) {
    const results: {
      id: number;
      status: 'success' | 'failed';
      message?: string;
      name?: string;
    }[] = [];

    const branchesToDeactivate: any[] = [];
    const inUse = await this.countActiveUsersByBranch(branchIds.map(Number));

    for (const id of branchIds) {
      const branch = await this.branchRepository.findOne({
        where: { branch_id: id, is_deleted: 0 },
      });

      if (!branch) {
        results.push({
          id,
          status: 'failed',
          message: `Branch with ID ${id} not found`,
          name: `ID ${id}`,
        });
        continue;
      }

      if (branch.is_active === 0) {
        results.push({
          id,
          status: 'failed',
          message: 'Branch is already inactive.',
          name: branch.branch_name,
        });
        continue;
      }

      if (branch.occupancy_type_code === 'head_office') {
        results.push({
          id,
          status: 'failed',
          message:
            'Head Office branch cannot be deactivated. Please designate another branch as the Head Office first.',
          name: branch.branch_name,
        });
        continue;
      }

      const activeUsers = inUse.get(Number(id));
      if (activeUsers) {
        results.push({
          id,
          status: 'failed',
          message: this.branchInUseMessage(
            branch.branch_name,
            activeUsers,
            'deactivated',
          ),
          name: branch.branch_name,
        });
        continue;
      }

      branchesToDeactivate.push(branch);

      results.push({
        id,
        status: 'success',
        name: branch.branch_name,
      });
    }

    // DB update
    if (branchesToDeactivate.length > 0) {
      await this.branchRepository
        .createQueryBuilder()
        .update()
        .set({ is_active: 0 })
        .where('branch_id IN (:...ids)', {
          ids: branchesToDeactivate.map((b) => b.branch_id),
        })
        .execute();
    }

    // Build message EXACTLY like category pattern
    const successful = results.filter((r) => r.status === 'success');
    const failed = results.filter((r) => r.status === 'failed');

    let message = '';

    if (failed.length === 1 && failed[0].message) {
      message = failed[0].message;
    } else if (failed.length > 1) {
      message =
        'One or more branches cannot be deactivated due to restrictions.';
    } else if (successful.length === 1) {
      message = `Branch ${successful[0].name} marked as inactive.`;
    } else if (successful.length > 1) {
      message = `${successful.length} branches marked as inactive.`;
    } else {
      message = 'No branches were processed.';
    }

    // =========
    // UPDATE REDIS (REUSABLE)
    // ============
    await this.redisService.delByPattern('organization-branches:*');
    await this.redisService.delByPattern('organization-branches-count:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*:*');
    if (branchesToDeactivate.length > 0) {
      await this.dropdownCache.invalidate(DROPDOWN.BRANCH);
    }

    return {
      success: successful.length > 0,
      message,
      details: results,
    };
  }

  async getOrganizationBranchesList(
    dto: ListViewDto,
    branchIds: number[] = [],
  ) {
    try {

      // ======================
      // Input Processing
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
      const cursorToken: string | null =
        typeof d.cursor === 'string' ? d.cursor : null;
      const direction: 'next' | 'prev' =
        d.direction === 'prev' ? 'prev' : 'next';
      // const jumpToLast: boolean =
      //   d.jumpToLast === true || dto.isLastPageMode === true;

      const jumpToLast: boolean = Boolean(d.jumpToLast || dto.isLastPageMode);

      if (jumpToLast) {
        dto.isLastPageMode = true;
      }

      const jumpPage: number | undefined = d.page ? Number(d.page) : undefined;
      const usingOffset = !!jumpPage && jumpPage > 1 && !jumpToLast;

      // ======================
      // REDIS CACHE KEY
      // ======================
      const cacheKey = buildListCacheKey({
        prefix: `organization-branches:${branchScopeKey(branchIds)}`,
        dto: dto,
        schema: dto.schema,
        login_user_id: dto.login_user_id,
      });

      const cached = await this.redisService.get(cacheKey);

      if (cached) {
        return cached;
      }

      // ======================
      // Apply Search and Filters
      // ======================
      const applySearchAndFilters = (qb: any) => {
        // Search
        searchArray.forEach((s, index) => {
          if (!s.values?.length) return;
          const value = s.values.join(' ');
          qb.andWhere(
            `(
            branch.branch_name ILIKE :s${index}
            OR branch.branch_code ILIKE :s${index}
            OR branch.city ILIKE :s${index}
            OR branch.state ILIKE :s${index}
            OR branch.country ILIKE :s${index}
            OR branch.branch_email ILIKE :s${index}
            OR CAST(branch.branch_id AS TEXT) ILIKE :s${index}
          )`,
            { [`s${index}`]: `%${escapeLike(value)}%` },
          );
        });

        // Filters
        for (const f of filters) {
          if (!f.values?.length) continue;
          const cleaned = f.values
            .map((v) => String(v))
            .filter((v) => v.toLowerCase() !== 'all' && v !== 'NaN');
          if (!cleaned.length) continue;

          switch (f.column) {
            case 'is_active':
              qb.andWhere('branch.is_active IN (:...is_active)', {
                is_active: cleaned.map(Number),
              });
              break;
            // Add more filter cases as needed
          }
        }

        // Branch filter
        if (branchIds.length) {
          qb.andWhere('branch.branch_id IN (:...branchIds)', { branchIds });
        }
      };

      // ======================
      // Build Base Query
      // ======================
      const buildBaseQuery = (qb: any) => {
        return qb
          .select([
            'branch.branch_id AS branch_id',
            'branch.branch_code AS branch_code',
            'branch.branch_name AS branch_name',
            'branch.occupancy_type_code AS type_code',
            'branch.is_active AS is_active',
          ])
          .where('branch.is_deleted = :deleted', { deleted: 0 });
      };

      // ======================
      // Count Query (Redis-cached — key = filters + search + branch only)
      // ======================
      const countKey =
        'organization-branches-count:' +
        JSON.stringify({ search: searchArray, filters, branchIds });
      const total = await getCachedCount(
        this.redisService,
        countKey,
        async () => {
          const countQb = buildBaseQuery(
            this.branchRepository.createQueryBuilder('branch'),
          );
          applySearchAndFilters(countQb);
          return countQb.getCount();
        },
        30,
        knownTotalVal,
      );

      // ======================
      // Main Query
      // ======================
      const qb = buildBaseQuery(
        this.branchRepository.createQueryBuilder('branch'),
      );
      applySearchAndFilters(qb);

      // ======================
      // Sorting
      // ======================
      const sortableMap: Record<string, string> = {
        branch_id: 'branch.branch_id',
        branch_code: 'branch.branch_code',
        branch_name: 'branch.branch_name',
        is_active: 'branch.is_active',
      };

      const idColumn = 'branch_id';
      const idDbColumn = 'branch.branch_id';
      const defaultSort = { column: 'branch_id', order: 'DESC' as const };

      // ======================
      // KEYSET / OFFSET / LAST-PAGE — shared core owns ORDER BY + cursor predicate.
      // ======================
      if (dto.getAll === true) {
        buildKeyset({
          qb,
          columnMap: sortableMap,
          sort: sortArray,
          defaultSort,
          idColumn,
          idDbColumn,
          cursor: null,
          direction: 'next',
        });
        const rawRows = await qb.getRawMany();
        const mergedRows = await this.addInUseFlags(rawRows.map((row) => ({
          branch_id: Number(row.branch_id),
          branch_code: row.branch_code,
          branch_name: row.branch_name,
          type_code: row.type_code,
          is_active: Number(row.is_active),
        })));


        const total = mergedRows.length;
        const response = {
          success: true,
          message: total
            ? 'Branches fetched successfully'
            : 'No branches found',
          data: mergedRows,
          meta: {
            total,
            totalPages: 1,
            currentPage: 1,
            limit: total,
            count: total,
            hasNextPage: false,
            hasPrevPage: false,
            startCursor: null,
            endCursor: null,
            nextCursor: null,
            prevCursor: null,
          },
        };
        await this.redisService.set(cacheKey, response, 30);
        return response;
      }

      let plan;
      if (jumpToLast) {
        plan = buildKeyset({
          qb,
          columnMap: sortableMap,
          sort: sortArray,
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
          sort: sortArray,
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
          sort: sortArray,
          defaultSort,
          idColumn,
          idDbColumn,
          cursor: cursorToken,
          direction,
        });
      }

      // ======================
      // Fetch Rows (limit+1 for keyset; exact limit for offset)
      // ======================
      const rawRows = usingOffset
        ? await qb.getRawMany()
        : await qb.limit(limit + 1).getRawMany();

      // Normalize numeric fields; keeps sortable keys (branch_id, branch_name...)
      // under their API names so finalizePage can build the cursor directly.
      const mergedRows = await this.addInUseFlags(rawRows.map((row) => ({
        branch_id: Number(row.branch_id),
        branch_code: row.branch_code,
        branch_name: row.branch_name,
        type_code: row.type_code,
        is_active: Number(row.is_active),
      })));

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
      // Response
      // ======================
      const response = {
        success: true,
        message: data.length
          ? 'Branches fetched successfully'
          : 'No branches found',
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
      console.error('getOrganizationBranchesList ERROR:', error);
      throw error;
    }
  }

  async getAllBranchesforDropdown(branchIds: number[] = []) {
    return this.dropdownCache.getOrSet(
      DROPDOWN.BRANCH,
      { variant: 'all', branchIds },
      async () => {
        const qb = this.branchRepository
          .createQueryBuilder('branch')
          .select([
            'branch.branch_id',
            'branch.branch_name',
            'branch.city',
            'branch.state',
            // 'head_office' for the head branch
            'branch.occupancy_type_code',
          ])
          .where('branch.is_deleted = :deleted', { deleted: 0 })
          .andWhere('branch.is_active = :isActive', { isActive: 1 })
          .orderBy('branch.branch_name', 'ASC');

        applyBranchFilter({
          qb,
          entityKey: 'Branch',
          branchIds,
        });

        const branches = await qb.getMany();

        const branchIdsList = branches.map((b) => b.branch_id);

        return branches.map((b) => ({
          value: b.branch_id,
          label: b.branch_name,
          city: b.city,
          state: b.state,
          occupancy_type_code: b.occupancy_type_code ?? null,
        }));
      },
    );
  }

  async getAllOrganizationBranches(): Promise<any> {
    try {
      const branches = await this.branchRepository
        .createQueryBuilder('branch')
        .select([
          'branch.branch_id AS branch_id',
          'branch.branch_name AS branch_name',
        ])
        .where('branch.is_active = :isActive', { isActive: 1 })
        .andWhere('branch.is_deleted = :isDeleted', { isDeleted: 0 })
        .orderBy('branch.branch_name', 'ASC')
        .getRawMany();

      const branchOptions = branches.map((b) => ({
        value: String(b.branch_id),
        label: b.branch_name,
      }));

      return {
        status: 200,
        message: 'Branches retrieved successfully',
        data: branchOptions,
      };
    } catch (error) {
      console.error('Error fetching branches:', error);
      throw new BadRequestException(
        `Error fetching branches: ${safeErrorMessage(error)}`,
      );
    }
  }

  async bulkImportBranches(
    dtos: any[],
    organizationId: number,
    userId: number,
  ) {
    const successBranches: any[] = [];
    const errorBranches: any[] = [];

    const localUserId = await this.userService.getUserByPublicID(+userId);

    // 🔹 FETCH EXISTING BRANCHES
    const existingBranches = await this.branchRepository.find({
      where: { is_active: 1, is_deleted: 0 },
    });

    const branchNameSet = new Set(
      existingBranches.map((b) => b.branch_name?.trim().toLowerCase()),
    );

    // 🔹 LAST COUNT FOR CODE
    let lastCount = await this.branchRepository.count();

    // 🔹 FEATURE RESTRICTION
    const enableFeatureRestriction =
      process.env.ENABLE_FEATURE_RESTRICTION === 'true';

    let maxBranches: number | null = null;
    let totalBranches = 0;

    if (enableFeatureRestriction) {
      const { assetRestriction, billingRestriction } =
        await RestrictionUtil.checkRestrictionAndLimitation(organizationId, 1);

      if (billingRestriction?.value) {
        maxBranches = Number(billingRestriction.value);
      } else if (assetRestriction?.overrideValue) {
        maxBranches = Number(assetRestriction.overrideValue);
      }

      totalBranches = await this.branchRepository.count({
        where: { is_deleted: 0 },
      });
    }

    // 🔹 PREPARE PAYLOADS
    const branchPayloads: any[] = [];

    for (const dto of dtos) {
      try {
        // ---------------- VALIDATION ----------------
        if (!dto.branch_name || typeof dto.branch_name !== 'string') {
          throw new Error('Branch name is required.');
        }

        const branchName = dto.branch_name.trim().toLowerCase();

        if (branchNameSet.has(branchName)) {
          throw new Error(`Branch '${dto.branch_name}' already exists.`);
        }

        branchNameSet.add(branchName);

        // if (dto.contact_number && !/^[6-9]\d{9}$/.test(dto.contact_number)) {
        //   throw new Error('Phone number must be 10 digits starting with 6-9.');
        // }

        // if (
        //   dto.branch_email &&
        //   !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dto.branch_email)
        // ) {
        //   throw new Error('Invalid email format.');
        // }

        if (dto.pincode && !/^\d{6}$/.test(dto.pincode)) {
          throw new Error('Pincode must be 6-digit.');
        }

        if (dto.country && dto.country !== 'India') {
          throw new Error('Country must be India.');
        }

        // ---------------- FEATURE RESTRICTION ----------------
        if (enableFeatureRestriction && maxBranches !== null) {
          if (totalBranches >= maxBranches) {
            throw new HttpException(
              `🚫 Branch creation limit reached — max ${maxBranches}`,
              HttpStatus.FORBIDDEN,
            );
          }
          totalBranches++;
        }

        // ---------------- GENERATE CODE ----------------
        lastCount++;
        const branchCode = `BR-${String(lastCount).padStart(3, '0')}`;

        // ---------------- PAYLOAD ----------------
        branchPayloads.push({
          branch_code: branchCode,
          branch_name: dto.branch_name,
          // contact_number: sanitize(dto.contact_number),
          // branch_email: sanitize(dto.branch_email),
          branch_street: sanitize(dto.branch_street),
          branch_landmark: sanitize(dto.branch_landmark),
          city: sanitize(dto.city),
          state: sanitize(dto.state),
          pincode: sanitize(dto.pincode),
          country: sanitize(dto.country),
          city_id: sanitize(dto.city_id),
          country_id: sanitize(dto.country_id),
          gst_no: sanitize(dto.gstNo),
          alternative_contact_number: sanitize(
            dto.alternative_contact_number,
          ),
          established_date: sanitize(dto.established_date) ?? new Date(),
          organization_id: organizationId,
          created_by: localUserId,
          is_active: 1,
          is_deleted: 0,
        });
      } catch (err) {
        errorBranches.push({
          ...dto,
          reason: safeErrorMessage(err, 'Unknown error'),
        });
      }
    }

    // 🔹 BULK INSERT
    let insertedBranches: any[] = [];

    if (branchPayloads.length > 0) {
      const result = await this.branchRepository
        .createQueryBuilder()
        .insert()
        .into('branches')
        .values(branchPayloads)
        .returning('*')
        .execute();

      insertedBranches = result.raw;

      successBranches.push(...insertedBranches);
    }

    // 🔹 UPDATE USAGE
    if (enableFeatureRestriction) {
      try {
        await UsageUtil.updateUsageCountInBothPortals(
          organizationId,
          1,
          totalBranches.toString(),
        );
      } catch (err) {
        console.error('Usage update failed:', err.message);
      }
    }

    // 🔹 METRIC
    const totalBranchesNow = await this.branchRepository
      .createQueryBuilder('branch')
      .where('branch.is_deleted = 0')
      .getCount();

    await this.organizationService.recordMetric('total_branches', totalBranchesNow);

    // ================================
    // 🔔 NOTIFICATION (SUMMARY)
    // ================================

    // console.log("point:12121")

    const BRANCH_CREATION_EVENT_ID = 55;

    const createdUser = await this.userRepository
      .createQueryBuilder('users')
      .where('users.user_id = :userId', { userId: localUserId })
      .getOne();


    const successCount = successBranches.length;

    const contextData = {
      updatedUser: {
        first_name: createdUser?.first_name,
        last_name: createdUser?.last_name,
      },
      // Key name used by the Billing template of event 55
      assetStockSerial: {
        quantity: successCount, // ✅ correct count
      },
    };
    const recipients: NotificationRecipient[] = [];

    if (createdUser?.users_business_email) {
      recipients.push({
        recipient_type: 'user',
        recipient_id: String(createdUser.user_id),
        recipient_email: createdUser.users_business_email,
      });
    }

    // Already saved: a failed e-mail must not report the save as failed.
    await this.notificationHelper
      .triggerEventNotification({
        eventId: BRANCH_CREATION_EVENT_ID,
        contextData,
        recipients,
        meta: {
          trace_id: `BRANCH_BULK_${Date.now()}`,
        },
      })
      .catch((err) => console.error('Branch import notification failed:', err?.message ?? err));

    // SUCESS BRANCH ADD IN SUPERADMIN BRANCH ACESS

    let updatedAccess: any;

    const tenantSchema = currentTenantSchema();
    const usersTable =
      tenantSchema && /^org_[A-Za-z0-9_]+$/.test(tenantSchema)
        ? `${tenantSchema}.users`
        : 'users';

    if (insertedBranches.length > 0) {
      const newBranchIds = insertedBranches.map((b) => Number(b.branch_id));

      // Same rule as createBranch: every Super Admin and the importing user
      // get the new branches; an empty/NULL branch_access ("all branches") is
      // left untouched. (Previously every Super Admin's access was rewritten
      // and the requester's cookie got the LAST admin's list.)
      await this.userRepository.query(
        `UPDATE ${usersTable}
            SET branch_access = ARRAY(
                  SELECT DISTINCT x FROM unnest(branch_access || $1::int[]) AS x ORDER BY x)
          WHERE is_deleted = 0
            AND (role_id = 1 OR user_id = $2)
            AND COALESCE(cardinality(branch_access), 0) > 0`,
        [newBranchIds, Number(localUserId) || 0],
      );
      invalidateAllTenantUserContexts();
    }

    // Requester's own (possibly updated) access, for the response cookie.
    const me = await this.userRepository.query(
      `SELECT branch_access FROM ${usersTable} WHERE user_id = $1 LIMIT 1`,
      [Number(localUserId) || 0],
    );
    updatedAccess = (me?.[0]?.branch_access ?? []).map(Number);

    try {
      await this.redisService.delByPattern('organization-branches:*');
      await this.redisService.delByPattern('organization-branches-count:*');
      await this.redisService.delByPattern('orgnizationprofile-getcounts:*');
      await this.dropdownCache.invalidate(DROPDOWN.BRANCH);
    } catch (cacheErr) {
      console.error(
        '⚠️ Branch saved, but post-commit cache invalidation failed:',
        cacheErr?.message ?? cacheErr,
      );
    }

    // 🔹 RESPONSE
    return {
      status: successBranches.length ? HttpStatus.CREATED : HttpStatus.CONFLICT,
      message:
        successBranches.length && errorBranches.length
          ? 'Bulk branches created with some conflicts.'
          : successBranches.length
            ? 'All branches created successfully.'
            : 'No branches created.',
      data: {
        created_count: successBranches.length,
        created_records: successBranches,
        error_records: errorBranches,
        branch_access: updatedAccess,
      },
    };
  }

  // VK IMPORT BRANCH
  async downloadBranchImportTemplate() {
    try {
      const workbook = await XlsxPopulate.fromBlankAsync();
      const mainSheet = workbook.sheet(0);
      mainSheet.name('Branch_Template');

      const dataSheet = workbook.addSheet('Data');

      // ============================
      // 1️⃣ Instructions
      // ============================
      const instructions = [
        'Instructions:',
        '1. Fill in the fields starting from row 8.',
        '2. Dropdown fields: State, Country.',
        '3. Do not edit the header row (Row 7).',
        '4. Branch Name is mandatory.',
        '5. Fields highlighted in red are compulsory and must be filled in.',
      ];

      instructions.forEach((text, index) => {
        mainSheet
          .cell(index + 1, 1)
          .value(text)
          .style({ bold: true, fontColor: '0000FF' });
      });

      // ============================
      // 2️⃣ Headers (UPDATED)
      // ============================
      const headers = [
        { label: 'Branch Name', required: true }, // A
        { label: 'Street', required: false }, // B
        { label: 'Landmark', required: false }, // C
        { label: 'City', required: false }, // D
        { label: 'State', required: false }, // E
        { label: 'Pincode', required: false }, // F
        { label: 'Country', required: false }, // G
      ];

      const columnWidths = [25, 25, 25, 25, 25, 25, 25];

      columnWidths.forEach((width, index) => {
        mainSheet.column(index + 1).width(width);
      });

      headers.forEach((item, index) => {
        const cell = mainSheet.cell(7, index + 1);
        cell.value(item.label).style({ bold: true });

        if (item.required) {
          cell.style({ fill: 'FFCCCC' });
        }
      });

      // ============================
      // 3️⃣ Data Sheet
      // ============================
      const states = [
        'Andhra Pradesh',
        'Arunachal Pradesh',
        'Assam',
        'Bihar',
        'Chhattisgarh',
        'Goa',
        'Gujarat',
        'Haryana',
        'Himachal Pradesh',
        'Jharkhand',
        'Karnataka',
        'Kerala',
        'Madhya Pradesh',
        'Maharashtra',
        'Manipur',
        'Meghalaya',
        'Mizoram',
        'Nagaland',
        'Odisha',
        'Punjab',
        'Rajasthan',
        'Sikkim',
        'Tamil Nadu',
        'Telangana',
        'Tripura',
        'Uttar Pradesh',
        'Uttarakhand',
        'West Bengal',
      ];

      const countries = ['India'];

      states.forEach((state, index) =>
        dataSheet.cell(index + 1, 1).value(state),
      );

      countries.forEach((country, index) =>
        dataSheet.cell(index + 1, 2).value(country),
      );

      const startRow = 8;
      const maxRow = 5000;

      // ============================
      // 4️⃣ Dropdowns (UPDATED COLUMN INDEX)
      // ============================

      // State → Column E
      mainSheet.range(`E${startRow}:E${maxRow}`).dataValidation({
        type: 'list',
        formula1: `Data!$A$1:$A$${states.length}`,
        allowBlank: true,
      });

      // Country → Column G
      mainSheet.range(`G${startRow}:G${maxRow}`).dataValidation({
        type: 'list',
        formula1: `Data!$B$1:$B$${countries.length}`,
        allowBlank: true,
      });

      // ============================
      // 5️⃣ Hide Data Sheet
      // ============================
      dataSheet.hidden(true);

      return await workbook.outputAsync();
    } catch (error) {
      console.error('Error generating branch template:', error);
      throw new Error('Failed to generate Excel branch template');
    }
  }

  async exportOrganizationBranchesExcel(
    dto: ListViewDtoForExcleExport,
    branchIds: number[] = [],
  ): Promise<Buffer> {
    try {
      const searchArray = dto.search || [];
      const filters = dto.filters || [];
      const sortArray = dto.sort || [];
      const visibleColumns = dto.visible_columns || {};
      const rangeFilters = dto.range_filters || [];
      const dateBetween = dto.date_between;
      const selectedIds = dto.selectedIds || [];
      const isSelectAll = (dto as any).isSelectAll;
      const excludeIds = (dto as any).excludeIds || [];

      const intColumns = [
        'branch_id',
        'city_id',
        'country_id',
        'is_active',
        'pincode',
      ];

      // ----------------------------------------------------
      // BASE QUERY (SAME AS LIST API)
      // ----------------------------------------------------
      const qb = this.branchRepository
        .createQueryBuilder('branch')
        .where('branch.is_deleted = :deleted', { deleted: 0 });

      // Branch scope (same rule as the list)
      const exportBranchScope = scopeIntegers(branchIds);
      if (exportBranchScope.length) {
        qb.andWhere('branch.branch_id IN (:...exportBranchScope)', {
          exportBranchScope,
        });
      }

      const baseSelect = [
        'branch.branch_id',
        'branch.branch_name',
        'branch.branch_code',
        'branch.is_active',
        'branch.created_at',
        'branch.updated_at',
        'branch.gst_no',
        'branch.city_id',
        'branch.country_id',
        'branch.branch_street',
        'branch.branch_landmark',
        'branch.city',
        'branch.state',
        'branch.country',
        'branch.pincode',
        'branch.established_date',
        'branch.contact_number',
        'branch.branch_email',
        'branch.alternative_contact_number',
      ];

      if (Object.keys(visibleColumns).length > 0) {
        Object.entries(visibleColumns).forEach(([col, show]) => {
          if (show) {
            assertColumn(qb, 'branch', col);
            baseSelect.push(`branch.${col}`);
          }
        });
      }

      qb.select(baseSelect);

      // ----------------------------------------------------
      // SELECTED IDS / EXCLUSIONS
      // ----------------------------------------------------
      if (isSelectAll) {
        if (excludeIds.length) {
          const numericExcludeIds = excludeIds
            .map(Number)
            .filter((n) => !isNaN(n));
          if (numericExcludeIds.length) {
            qb.andWhere('branch.branch_id NOT IN (:...numericExcludeIds)', {
              numericExcludeIds,
            });
          }
        }
      } else if (selectedIds.length) {
        const numericSelectedIds = selectedIds
          .map(Number)
          .filter((n) => !isNaN(n));
        if (numericSelectedIds.length) {
          qb.andWhere('branch.branch_id IN (:...numericSelectedIds)', {
            numericSelectedIds,
          });
        }
      }

      // ----------------------------------------------------
      // SEARCH (UNCHANGED)
      // ----------------------------------------------------
      searchArray.forEach((s, i) => {
        if (!s.values?.length) return;

        const val = s.values.join(' ');

        qb.andWhere(
          `(
          branch.branch_name ILIKE :s${i} OR
          branch.branch_code ILIKE :s${i} OR
          branch.city ILIKE :s${i} OR
          branch.state ILIKE :s${i} OR
          branch.country ILIKE :s${i} OR
          branch.branch_email ILIKE :s${i} OR
          CAST(branch.branch_id AS TEXT) ILIKE :s${i}
        )`,
          { [`s${i}`]: `%${escapeLike(val)}%` },
        );
      });

      // ----------------------------------------------------
      // FILTERS (UNCHANGED)
      // ----------------------------------------------------
      for (const f of filters) {
        if (!f.values?.length) continue;

        assertColumn(qb, 'branch', f.column);
        const isInt = intColumns.includes(f.column);
        const values = isInt ? f.values.map(Number) : f.values;

        if (isInt) {
          qb.andWhere(`branch.${f.column} IN (:...${f.column})`, {
            [f.column]: values,
          });
        } else {
          qb.andWhere(
            new Brackets((qb2) => {
              values.forEach((v, i) => {
                qb2.orWhere(`branch.${f.column} ILIKE :${f.column}_${i}`, {
                  [`${f.column}_${i}`]: `%${escapeLike(v)}%`,
                });
              });
            }),
          );
        }
      }

      // ----------------------------------------------------
      // DATE BETWEEN (UNCHANGED)
      // ----------------------------------------------------
      if (dateBetween?.column && dateBetween?.date) {
        const [colStart, colEnd] = dateBetween.column.split(',');
        assertColumn(qb, 'branch', colStart);
        assertColumn(qb, 'branch', colEnd);

        const d = new Date(dateBetween.date);
        const start = new Date(d);
        start.setHours(0, 0, 0, 0);
        const end = new Date(d);
        end.setHours(23, 59, 59, 999);

        qb.andWhere(
          `(branch.${colStart} BETWEEN :start AND :end OR 
          branch.${colEnd} BETWEEN :start AND :end)`,
          { start, end },
        );
      }

      // ----------------------------------------------------
      // RANGE FILTERS (UNCHANGED)
      // ----------------------------------------------------
      for (const rf of rangeFilters) {
        if (!rf.column) continue;
        if (rf.from !== undefined || rf.to !== undefined) assertColumn(qb, 'branch', rf.column);

        if (rf.from !== undefined) {
          qb.andWhere(`branch.${rf.column} >= :from_${rf.column}`, {
            [`from_${rf.column}`]: rf.from,
          });
        }

        if (rf.to !== undefined) {
          qb.andWhere(`branch.${rf.column} <= :to_${rf.column}`, {
            [`to_${rf.column}`]: rf.to,
          });
        }
      }

      // ----------------------------------------------------
      // SORTING — same whitelist as the list (getOrganizationBranchesList);
      // UI names never go into ORDER BY. branch_id breaks ties.
      // ----------------------------------------------------
      const exportSortMap: Record<string, string> = {
        branch_id: 'branch.branch_id',
        branch_code: 'branch.branch_code',
        branch_name: 'branch.branch_name',
        is_active: 'branch.is_active',
        created_at: 'branch.created_at',
      };
      const exportSorts = sortArray.filter((s) => exportSortMap[s.column]);
      if (exportSorts.length > 0) {
        exportSorts.forEach((s) => {
          qb.addOrderBy(
            exportSortMap[s.column],
            statusSortOrder(
              exportSortMap[s.column],
              s.order?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC',
            ),
            s.order?.toUpperCase() === 'DESC' ? 'NULLS LAST' : 'NULLS FIRST',
          );
        });
        qb.addOrderBy(
          'branch.branch_id',
          exportSorts[0].order?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC',
        );
      } else {
        qb.orderBy('branch.branch_id', 'DESC');
      }

      // ----------------------------------------------------
      // FETCH ALL (NO PAGINATION FOR EXPORT)
      // ----------------------------------------------------
      const results = await qb.getMany();

      // ----------------------------------------------------
      // EXCEL GENERATION
      // ----------------------------------------------------
      const workbook = await XlsxPopulate.fromBlankAsync();
      const sheet = workbook.sheet(0);
      sheet.name('Branches');

      const headers = [
        'Sr. No.',
        'Branch Code',
        'Branch Name',
        'Status',
      ];

      headers.forEach((h, i) =>
        sheet
          .cell(1, i + 1)
          .value(h)
          .style({ bold: true }),
      );

      results.forEach((branch, i) => {
        const row = i + 2;

        sheet.cell(row, 1).value(i + 1);
        sheet.cell(row, 2).value(branch.branch_code || '');
        sheet.cell(row, 3).value(branch.branch_name || '');
        sheet.cell(row, 4).value(branch.is_active ? 'Active' : 'Inactive');
      });

      headers.forEach((_, i) =>
        sheet.column(i + 1).width(headers[i].length + 12),
      );

      formatExcelTable(sheet);
      return await workbook.outputAsync();
    } catch (error) {
      console.error('exportOrganizationBranchesExcel ERROR:', error);
      throw error;
    }
  }

  async findPincodeviaStateAndCity(pincode: string) {
    return this.pincodesRepository.findOne({
      where: { pincode },
      select: ['city', 'state'], // only fetch what you need
    });
  }
}
