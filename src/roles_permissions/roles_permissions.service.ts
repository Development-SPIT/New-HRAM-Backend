import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DropdownCacheService } from 'src/common/redis/dropdown-cache.service';
import { DROPDOWN } from 'src/common/redis/dropdown-entities';
import { RedisService } from 'src/common/redis/redis.service';
import { User } from 'src/organizational-profile/entity/organizational-user.entity';
import { CasbinRule } from 'src/organizational-profile/entity/policy-builder/casbin-rule.entity';
import { Brackets, DataSource, ILike, Repository } from 'typeorm';
import { DeleteRoleDto } from './dto/delete-roles_permission.dto';
import { RoleType, RolesPermission } from './entities/roles_permission.entity';
import { CreateRoleWithPermissionsDto } from 'src/organization_roles_permission/dto/role_permission.dto';
import { NotificationHelper, NotificationRecipient } from 'src/common/notifications/notifications.helper';
import { Roles } from 'src/organization_roles_permission/entity/role.entity';
import { validateRoleName } from './role-name.validator';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';

@Injectable()
export class RolesPermissionsService {



  constructor(

    @InjectRepository(RolesPermission)
    private rolesPermissionRepository: Repository<RolesPermission>,


    

    @InjectRepository(User)
    private readonly userRepo: Repository<User>,

      private readonly notificationHelper: NotificationHelper,
    
        @InjectRepository(Roles)
        private readonly roleRepository: Repository<Roles>,
    
    
    private readonly dataSource: DataSource,
    private readonly dropdownCache: DropdownCacheService,
    private readonly redisService: RedisService,

  ) { }

  async createOrganizationRolesPermission(dto: CreateRoleWithPermissionsDto, createdBy: number) {
    // NA-3570 / NA-3571: length and digit rules, trimmed name is stored
    dto = { ...dto, roleName: validateRoleName(dto.roleName) };

    // Validate if the user exists
    const userExists = await this.userRepo.findOne({ where: { register_user_login_id: createdBy } });
    if (!userExists) {
      throw new HttpException(
        { status: HttpStatus.BAD_REQUEST, message: 'Invalid createdBy user ID' },
        HttpStatus.BAD_REQUEST,
      );
    }

  // ===========================================
// Check Duplicate Role Name
// Ignore spaces, underscores and special characters
// ===========================================

const normalizedRoleName = dto.roleName
  ?.toLowerCase()
  .replace(/[^a-z0-9]/g, '');

if (!normalizedRoleName) {
  throw new HttpException(
    {
      status: HttpStatus.BAD_REQUEST,
      message: 'Role name cannot be empty',
    },
    HttpStatus.BAD_REQUEST,
  );
}

const existingRole = await this.roleRepository
  .createQueryBuilder('role')
  .where('role.is_active = :isActive', { isActive: true })
  .andWhere('role.is_deleted = :isDeleted', { isDeleted: false })
  .andWhere(
    `REGEXP_REPLACE(
      LOWER(role.role_name),
      '[^[:alnum:]]',
      '',
      'g'
    ) = :normalizedRoleName`,
    { normalizedRoleName },
  )
  .getOne();

if (existingRole) {
  throw new HttpException(
    {
      status: HttpStatus.CONFLICT,
      message: `Role name '${dto.roleName}' already exists`,
    },
    HttpStatus.CONFLICT,
  );
}

    // Create the role
    const role = this.roleRepository.create({
      role_name: dto.roleName,
      // Never trust the client: roles created through the API are always
      // 'custom'. 'system' roles are seeded and cannot be deleted in the UI.
      role_type: RoleType.CUSTOM,
      role_description: dto.roledescription,
      created_by: userExists.user_id,
      is_compulsary: dto.is_compulsary,
      is_outside_organization: dto.is_outside_organization,
    });
    const savedRole = await this.roleRepository.save(role);

    await this.redisService.delByPattern("orgnization-roles:*");

    // ===========================================
    // 🔔 ROLE CREATION NOTIFICATION
    // ===========================================
    const ROLE_CREATED_EVENT_ID = 10;

    // Fetch user (already validated above, but reuse cleanly)
    const updatedUser = userExists;

    // Prepare context
    const contextData = {
      role: {
        role_name: savedRole.role_name,
        created_by: `${updatedUser.first_name ?? ''} ${updatedUser.last_name ?? ''}`,
      },
    };

    // Recipients
    const recipients: NotificationRecipient[] = [];

    if (updatedUser?.users_business_email) {
      recipients.push({
        recipient_type: 'user',
        recipient_id: String(updatedUser.user_id),
        recipient_email: updatedUser.users_business_email,
      });
    }

    // Trigger event
    // Already saved: a failed e-mail must not report the save as failed.
    await this.notificationHelper
      .triggerEventNotification({
        eventId: ROLE_CREATED_EVENT_ID,
        contextData,
        recipients,
        meta: {
          trace_id: savedRole.role_name,
        },
      })
      .catch((err) => console.error('Role notification failed:', err?.message ?? err));

    await this.dropdownCache.invalidate(DROPDOWN.ROLE);
    await this.redisService.delByPattern('orgnization-roles:*')

    // Return a success response in REST API format
    return {
      status: 200,
      message: 'Role and permissions created successfully',
      data: {
        role: {
          role_id: savedRole.role_id,
          role_name: savedRole.role_name,
          created_by: savedRole.created_by,
          created_at: savedRole.createdAt,
          updated_at: savedRole.updatedAt,
          is_active: savedRole.is_active,
          is_deleted: savedRole.is_deleted,
          is_compulsary: savedRole.is_compulsary,
          role_type: savedRole.role_type,
          is_outside_organization: savedRole.is_outside_organization,
        },
        permissions: {
          role_id: savedRole.role_id,

        }
      }
    };
  }

   async getAllOrganizationRoles(): Promise<any> {
    try {
      const rawResult = await this.roleRepository
        .createQueryBuilder('role')
        .select(['role.role_id AS id', 'role.role_name AS name'])
        .where('role.is_active = :isActive', { isActive: true })
        .andWhere('role.is_deleted = :isDeleted', { isDeleted: false })
        .orderBy('role.role_name', 'ASC')
        .getRawMany();

      const result = rawResult.map((r) => ({
        value: r.id,
        label: r.name,
      }));

      return {
        status: 'success',
        message: 'Roles retrieved successfully.',
        data: result,
      };
    } catch (error) {
      console.error(error);
      throw new BadRequestException(
        `Error fetching roles: ${safeErrorMessage(error)}`,
      );
    }
  }

async findAll(searchQuery: string) {
  const queryRunner = this.dataSource.createQueryRunner();

  try {
    // ======================
    // Normalize Search Query
    // ======================
    const rawSearch = searchQuery?.trim().replace(/\s+/g, ' ') ?? '';
    const hasSearch = !!rawSearch;

    // escape LIKE wildcards so "%" and "_" are treated as plain characters
    const escapedSearch = rawSearch.replace(/[\\%_]/g, '\\$&');

    // loose match: ignores spaces and symbols
    const normalizedSearch = rawSearch.toLowerCase().replace(/[^a-z0-9]/g, '');

    // ======================
    // Redis Cache Key
    // ======================
    const cacheKey = hasSearch
      ? `orgnization-roles:search:${encodeURIComponent(rawSearch.toLowerCase())}`
      : 'orgnization-roles:all';

    // ======================
    // Check Redis Cache
    // ======================
    const cached = await this.redisService.get(cacheKey);

    if (cached != null) {
      return cached;
    }


    // ======================
    // Connect Query Runner
    // ======================
    await queryRunner.connect();

    const checkPath = await queryRunner.query('SHOW search_path;');

    // ======================
    // Build Query
    // ======================
    const queryBuilder = queryRunner.manager
      .getRepository(RolesPermission)
      .createQueryBuilder('organization_roles')
      .leftJoinAndSelect('organization_roles.createdBy', 'createdBy')
      .where({
        is_active: true,
        is_deleted: false,
      });

    // ======================
    // Search: literal match OR loose match
    // ======================
    if (hasSearch) {
      queryBuilder.andWhere(
        new Brackets((qb) => {
          // literal: "%" finds "d%htr", "..." finds "a...b"
          qb.where(`organization_roles.role_name ILIKE :literal ESCAPE '\\'`, {
            literal: `%${escapedSearch}%`,
          });

          // loose: "d htr" or "D-HTR" still finds "d%htr"
          if (normalizedSearch) {
            qb.orWhere(
              `REGEXP_REPLACE(LOWER(organization_roles.role_name), '[^[:alnum:]]', '', 'g') LIKE :loose`,
              { loose: `%${normalizedSearch}%` },
            );
          }
        }),
      );
    }

    // ======================
    // Fetch Roles
    // ======================
    const [results, total] = await queryBuilder
      .orderBy('organization_roles.role_name', 'ASC')
      .getManyAndCount();


    // ======================
    // Fetch User & Permission Counts
    // ======================
    const rolesWithCounts = await Promise.all(
      results.map(async (role) => {
        const userCount = await queryRunner.manager
          .getRepository(User)
          .count({
            where: {
              role_id: role.role_id,
              is_active: 1,
              is_deleted: 0,
            },
          });

        // Count permissions from casbin_rule
        const permissionCountResult = await queryRunner.manager
          .getRepository(CasbinRule)
          .createQueryBuilder('cr')
          .where('cr.v0 = :role', {
            role: role.role_id.toString(),
          })
          .andWhere('cr.isAllowed = true')
          .getCount();

        return {
          ...role,
          permissions: null,
          userCount,
          canDelete: userCount === 0,
          permissionCount: permissionCountResult,
        };
      }),
    );

    // ======================
    // Prepare Response
    // ======================
    const response = {
      data: rolesWithCounts,
      total,
    };

    // ======================
    // Save To Redis
    // ======================
    await this.redisService.set(cacheKey, response, 300);

    return response;
  } catch (error) {
    console.error('Error in findAll with QueryRunner:', error);
    throw new Error('Error while fetching roles.');
  } finally {
    await queryRunner.release();
  }
}

  async getAllRolesForDropdown() {
    return this.dropdownCache.getOrSet(DROPDOWN.ROLE, null, async () => {

      const roles = await this.rolesPermissionRepository.find({
        where: { is_active: true, is_deleted: false },
        order: { role_name: 'ASC' },
      });

      // Map to { value, label } format for dropdown
      const dropdownRoles = roles.map((role) => ({
        value: role.role_id,
        label: role.role_name,
      }));

      return dropdownRoles;
    });
  }

 

  async deleteRoleWithPermissions(deleteRoleDto: DeleteRoleDto) {
    const { role_id } = deleteRoleDto;

    // Check if role_id is provided and not null or undefined
    if (!role_id) {
      throw new BadRequestException('Role ID is required and cannot be null');
    }

    // Fetch the role from the database using the role_id
    const role = await this.rolesPermissionRepository.findOne({
      where: { role_id },

    });

    if (!role) {
      throw new NotFoundException(`Role with ID ${role_id} not found`);
    }

    // Unscoped in-use check: active users holding this role, all branches (same as the list userCount)
    const roleUserCount = await this.rolesPermissionRepository.manager
      .getRepository(User)
      .count({ where: { role_id, is_active: 1, is_deleted: 0 } });
    if (roleUserCount > 0) {
      throw new BadRequestException(
        'Role is in use and cannot be deleted (it may be used in other branches).',
      );
    }

    // Mark the role as deleted
    role.is_deleted = true;
    role.is_active = false;

    // Save the updated role entity
    await this.rolesPermissionRepository.save(role);

    await this.dropdownCache.invalidate(DROPDOWN.ROLE);
    await this.redisService.delByPattern("orgnization-roles:*");

    return {
      role
    };
  }

}
