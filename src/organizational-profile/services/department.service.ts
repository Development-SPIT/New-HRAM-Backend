import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
import {
  NotificationHelper,
  NotificationRecipient,
} from 'src/common/notifications/notifications.helper';
import { DropdownCacheService } from 'src/common/redis/dropdown-cache.service';
import { DROPDOWN } from 'src/common/redis/dropdown-entities';
import { RedisService } from 'src/common/redis/redis.service';
import { escapeLike } from 'src/common/utils/like';
import { DeleteDepartmentsDto } from '../dto/delete-department-dto';
import { CreateDepartmentsDto } from '../dto/department.dto';
import { EditDepartmentDto } from '../dto/update-dept.dto';
import { Department } from '../entity/department.entity';
import { Designations } from '../entity/designations.entity';
import { User } from '../entity/organizational-user.entity';
import { OrganizationService } from '../organizational-profile.service';
import { branchScopeKey, scopeIntegers } from '../profile-helpers';
import { DepartmentConifg } from '../public_schema_entity/department-config.entity';

/** Departments and their dropdowns. */
@Injectable()
export class DepartmentService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly notificationHelper: NotificationHelper,
    private readonly dropdownCache: DropdownCacheService,
    private readonly organizationService: OrganizationService,

    @InjectRepository(Department)
    private readonly departmentRepository: Repository<Department>,
  ) {}

  async fetchDepartmentconfig(
    page: number,
    limit: number,
    searchQuery: string,
  ): Promise<any> {
    try {
      const queryBuilder = this.dataSource
        .getRepository(DepartmentConifg)
        .createQueryBuilder('departmentconfig')
        .where('departmentconfig.is_active = :isActive', { isActive: true })
        .andWhere('departmentconfig.is_deleted = :isDeleted', {
          isDeleted: false,
        });

      if (searchQuery && searchQuery.trim() !== '') {
        queryBuilder.andWhere(
          'departmentconfig.department_name ILIKE :search',
          { search: `%${escapeLike(searchQuery)}%` },
        );
      }

      const [result, total] = await queryBuilder
        .orderBy('departmentconfig.department_name', 'ASC')
        .addOrderBy('departmentconfig.departmentId', 'ASC')
        .skip((page - 1) * limit)
        .take(limit)
        .getManyAndCount();

      if (!result || result.length === 0) {
        throw new BadRequestException(
          'No departments found with the specified criteria.',
        );
      }

      return {
        status: 'success',
        message: 'Departments retrieved successfully.',
        data: result,
        total,
        currentPage: Number(page),
        totalPages: Math.ceil(total / limit),
      };
    } catch (error) {
      console.error(error);
      throw new BadRequestException(
        `Error fetching departments: ${safeErrorMessage(error)}`,
      );
    }
  }

  async fetchDepartments(
    page: number,
    limit: number,
    searchQuery: string,
  ): Promise<any> {
    try {
      const queryBuilder = this.dataSource
        .getRepository(Department)
        .createQueryBuilder('department')
        .where('department.is_active = 1')
        .andWhere('department.is_deleted = 0');

      if (searchQuery && searchQuery.trim() !== '') {
        queryBuilder.andWhere('department.department_name ILIKE :search', {
          search: `%${escapeLike(searchQuery)}%`,
        });
      }

      const [result, total] = await queryBuilder
        .orderBy('department.created_at', 'DESC')
        .addOrderBy('department.department_id', 'DESC')
        .skip((page - 1) * limit)
        .take(limit)
        .getManyAndCount();

      return {
        status: 'success',
        message: result.length
          ? 'Departments retrieved successfully.'
          : 'No departments found.',
        data: result,
        total,
        currentPage: Number(page),
        totalPages: Math.ceil(total / limit),
      };
    } catch (error) {
      console.error(error);
      throw new BadRequestException(
        `Error fetching departments: ${safeErrorMessage(error)}`,
      );
    }
  }

  async fetchOrganizationDeparments(
    searchQuery: string = '',
    branchIds: number[] = [],
  ): Promise<any> {
    try {
      // ======================
      // Redis Cache Key
      // ======================

      // employee_count is branch-scoped, so the key must carry the scope
      const cacheKey = `organization-deparments:${branchScopeKey(branchIds)}:${searchQuery}`;

      // ======================
      // Check Redis Cache
      // ======================

      const cached = await this.redisService.get(cacheKey);

      if (cached) {
        return cached;
      }

      // ======================
      // Base Query
      // ======================
      const scopeIds = scopeIntegers(branchIds);
      const userScopeSql = scopeIds.length
        ? ` AND user.branch_id IN (${scopeIds.join(',')})`
        : '';
      const usrScopeSql = scopeIds.length
        ? ` AND usr.branch_id IN (${scopeIds.join(',')})`
        : '';
      const qb = this.dataSource
        .createQueryBuilder()
        .select('d.*')
        .addSelect('u.first_name', 'departmentHead_first_name')
        .addSelect('u.last_name', 'departmentHead_last_name')
        .addSelect((subQuery) => {
          return subQuery
            .select('COUNT(*)')
            .from(User, 'user')
            .where('user.department_id = d.department_id')
            .andWhere('user.is_active = 1')
            .andWhere('user.is_deleted = 0' + userScopeSql);
        }, 'employeeCount')
        .addSelect((subQuery) => {
          return subQuery
            .select('COUNT(*)')
            .from(User, 'user')
            .where('user.department_id = d.department_id')
            .andWhere('user.is_active = 1')
            .andWhere('user.is_deleted = 0');
        }, 'employeeCountAll')
        .addSelect((subQuery) => {
          return subQuery
            .select(
              `
            json_agg(
              json_build_object(
                'designation_id', des.designation_id,
                'designation_name', des.designation_name,
                'desg_description', des.desg_description,
                'parent_department', des.parent_department,
                'parent_department_name', d.department_name, 
                'created_at', des.created_at,
                'updated_at', des.updated_at,
                'is_active', des.is_active,
                'is_deleted',des.is_deleted,
                'can_delete', NOT EXISTS (SELECT 1 FROM users usr WHERE usr.designation_id = des.designation_id AND usr.is_deleted = 0),
                'employee_count', (
                  SELECT COUNT(*)
                  FROM users usr
                  WHERE usr.designation_id = des.designation_id
                  AND usr.is_active = 1
                  AND usr.is_deleted = 0${usrScopeSql}
                )
              )
            )
          `,
            )
            .from(Designations, 'des')
            .where('des.parent_department = d.department_id')
            .andWhere('des.is_deleted = 0')
            .andWhere('des.is_active = 1');
        }, 'designations')
        .from(Department, 'd')
        .leftJoin('users', 'u', 'u.user_id = d.department_head_id')
        .where('d.is_deleted = 0');


      // ======================
      // SEARCH
      // ======================

      // 🔍 APPLY SEARCH ONLY IF SEARCHQUERY IS PROVIDED
      if (searchQuery && searchQuery.trim() !== '') {
        qb.andWhere('d.department_name ILIKE :search', {
          search: `%${escapeLike(searchQuery)}%`,
        });
      }

      qb.orderBy('d.department_name', 'ASC');

      const rawResult = await qb.getRawMany();



      if (!rawResult || rawResult.length === 0) {
        throw new BadRequestException('No departments found.');
      }

      const result = rawResult.map((r) => ({
        departmentId: r.department_id,
        departmentName: r.department_name,
        dept_description: r.dept_description,
        departmentHeadId: r.department_head_id,
        departmentHeadName: [
          r.departmentHead_first_name,
          r.departmentHead_last_name,
        ]
          .filter(Boolean)
          .join(' '),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deleted: r.is_deleted,
        active: r.is_active,
        employeeCount: Number(r.employeeCount) || 0,
        canDelete:
          (Array.isArray(r.designations) ? r.designations.length : 0) === 0 &&
          Number(r.employeeCountAll || 0) === 0,
        canDeactivate:
          (Array.isArray(r.designations) ? r.designations.length : 0) === 0 &&
          Number(r.employeeCountAll || 0) === 0,
        designationCount: Array.isArray(r.designations)
          ? r.designations.length
          : 0,
        designations: r.designations || [],
      }));

      // If no departments found, return empty array safely
      if (!rawResult || rawResult.length === 0) {
        return {
          status: 'success',
          message: 'No departments available.',
          data: [],
          pagination: {
            totalItems: 0,
          },
        };
      }


      const response = {
        status: 'success',
        message: 'Departments retrieved successfully.',
        data: result,
        pagination: {
          totalItems: result.length,
        },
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
      console.error(error);
      throw new BadRequestException(
        `Error fetching departments: ${safeErrorMessage(error)}`,
      );
    }
  }

  async fetchOrganizationDepartmentsDropdown(
    searchQuery: string = '',
  ): Promise<any> {
    return this.dropdownCache.getOrSet(
      DROPDOWN.DEPARTMENT,
      { variant: 'fetchOrganization', searchQuery },
      async () => {
        try {
          // const result = await this.dataSource
          //   .createQueryBuilder()
          //   .select(['d.department_id', 'd.department_name'])
          //   .from(Department, 'd')
          //   .where('d.is_deleted = 0')
          //   .andWhere('d.is_active = 1')
          //   .andWhere(searchQuery ? 'd.department_name ILIKE :search' : 'TRUE', {
          //     search: `%${searchQuery}%`,
          //   })
          //   .orderBy('d.department_name', 'ASC')
          //   .getRawMany();

          const result = await this.dataSource
            .getRepository(Department)
            .createQueryBuilder('d')
            .where('d.is_deleted = 0')
            .andWhere('d.is_active = 1')
            .andWhere(
              searchQuery ? 'd.department_name ILIKE :search' : 'TRUE',
              {
                search: `%${escapeLike(searchQuery)}%`,
              },
            )
            .orderBy('d.department_name', 'ASC')
            .getMany();

          return {
            status: 'success',
            message: 'Departments retrieved successfully.',
            data: result,
          };
        } catch (error) {
          console.error(error);
          throw new BadRequestException(
            `Error fetching departments: ${safeErrorMessage(error)}`,
          );
        }
      },
    );
  }

  // GET ALL ORGANIZATION DEPARTMENT AND ITS DESIGNATIONS
  async getAllDepartmentAndItsDegination(): Promise<any> {
    try {
      const rawResult = await this.dataSource
        .createQueryBuilder()
        .select('d.department_id', 'departmentId')
        .addSelect('d.department_name', 'departmentName')
        .addSelect((subQuery) => {
          return subQuery
            .select(
              `json_agg(
                    json_build_object(
                      'designationId', des.designation_id,
                      'designationName', des.designation_name
                    )
                  )`,
            )
            .from(Designations, 'des')
            .where('des.parent_department = d.department_id')
            .andWhere('des.is_active = 1')
            .andWhere('des.is_deleted = 0');
        }, 'designations')
        .from(Department, 'd')
        .where('d.is_active = 1')
        .andWhere('d.is_deleted = 0')
        .orderBy('d.department_name', 'ASC')
        .getRawMany();

      const result = rawResult.map((r) => ({
        value: r.departmentId,
        label: r.departmentName,
        children: r.designations || [], // array of { designationId, designationName }
      }));

      return {
        status: 'success',
        message: 'Departments for dropdown retrieved successfully.',
        data: result,
      };
    } catch (error) {
      console.error(error);
      throw new BadRequestException(
        `Error fetching departments for dropdown: ${safeErrorMessage(error)}`,
      );
    }
  }

  async createDepartments(
    createDepartmentsDto: CreateDepartmentsDto,
    userId: number,
  ): Promise<any> {
    const {
      departmentIds,
      newDepartmentNames = [],
      existingDepartmentNames = [],
      departmentHeadId,
      dept_description = '',
    } = createDepartmentsDto;


    const trimmedNewNames = newDepartmentNames.map((name) => name.trim());
    const trimmedExistingNames = existingDepartmentNames.map((name) =>
      name.trim(),
    );

    const departmentNamesToProcess = [
      ...trimmedExistingNames,
      ...trimmedNewNames,
    ];

    if (departmentNamesToProcess.length === 0) {
      return { success: false, message: 'No departments provided' };
    }

    // Rules apply to new names only; existing departments are picked by id.
    for (const name of trimmedNewNames) {
      if (!name) {
        throw new BadRequestException('Department name is required.');
      }
      if (name.length > 50) {
        throw new BadRequestException(
          'Department name cannot exceed 50 characters.',
        );
      }
      if (!/^[A-Za-z0-9 .,&'()\/-]+$/.test(name)) {
        throw new BadRequestException(
          "Department name can only contain letters, numbers, spaces and . , & ' ( ) / -",
        );
      }
      if (!/\p{L}/u.test(name)) {
        throw new BadRequestException(
          'Department names must contain at least one letter.',
        );
      }
    }

    try {
      const departmentRepository = this.dataSource.getRepository(Department);
      const userRepository = this.dataSource.getRepository(User);

      const allDepartments = await departmentRepository.find({
        where: { is_deleted: 0 },
      });
      const existingNamesInDb = allDepartments.map((dept) =>
        dept.department_name.trim().toLowerCase(),
      );

      const seen = new Set<string>();
      const newDepartmentsToSave = [];

      for (const name of departmentNamesToProcess) {
        const lowerTrimmed = name.trim().toLowerCase();
        const isDuplicate =
          existingNamesInDb.includes(lowerTrimmed) || seen.has(lowerTrimmed);

        if (!isDuplicate) {
          seen.add(lowerTrimmed);

          const department: any = {
            department_name: name.trim(),
            dept_description,
          };

          // ✅ if department head is provided, set relation
          if (departmentHeadId) {
            const head = await userRepository.findOne({
              where: { user_id: departmentHeadId },
            });
            if (head) department.departmentHead = head;
          }

          newDepartmentsToSave.push(department);
        }
      }

      if (newDepartmentsToSave.length > 0) {
        const savedDepartments =
          await departmentRepository.save(newDepartmentsToSave);

        const totalDepartments = await departmentRepository.count();
        await this.organizationService.recordMetric('total_departments', totalDepartments);

        const DEPARTMENT_CREATION_EVENT_ID = 43;

        const createdUser = await userRepository.findOne({
          where: { user_id: userId }, // or logged in user id
        });

        for (const department of savedDepartments) {
          const contextData = {
            department: {
              department_name: department.department_name,
              created_by:
                `${createdUser?.first_name ?? ''} ${createdUser?.last_name ?? ''}`.trim(),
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
              eventId: DEPARTMENT_CREATION_EVENT_ID,
              contextData,
              recipients,
              meta: {
                trace_id: `department-${department.department_id}`,
              },
            })
            .catch((err) => console.error('Department notification failed:', err?.message ?? err));
        }

        await this.dropdownCache.invalidate(DROPDOWN.DEPARTMENT);

        await this.redisService.delByPattern('organization-deparments:*');
        await this.redisService.delByPattern('organization-designation:*');
        await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

        return {
          success: true,
          message: 'New departments added',
          data: savedDepartments,
        };
      } else {
        return { success: false, message: 'Department already exists' };
      }
    } catch (error) {
      console.error('Error saving departments:', error);
      throw new BadRequestException('Error saving departments.');
    }
  }

  async editDepartment(id: number, dto: EditDepartmentDto): Promise<any> {
    const repo = this.dataSource.getRepository(Department);

    const existing = await repo.findOne({
      where: { department_id: id, is_deleted: 0 },
      relations: ['departmentHead'],
    });

    // after
    if (!existing) {
      throw new NotFoundException(`Department with ID ${id} not found`);
    }

    // Validate name only when it is being changed
    if (dto.departmentName) {
      const newName = dto.departmentName.trim();

      if (!newName) {
        throw new BadRequestException('Department name cannot be empty');
      }

      const duplicate = await repo
        .createQueryBuilder('dept')
        .where('dept.is_deleted = 0')
        .andWhere('LOWER(TRIM(dept.department_name)) = :name', {
          name: newName.toLowerCase(),
        })
        .andWhere('dept.department_id != :id', { id })
        .getOne();

      if (duplicate) {
        throw new BadRequestException(`Department "${newName}" already exists`);
      }
    }

    // Update only passed fields
    if (dto.departmentName)
      existing.department_name = dto.departmentName.trim();

    if (dto.dept_description)
      existing.dept_description = dto.dept_description.trim();

    if (dto.departmentHeadId) {
      const userRepo = this.dataSource.getRepository(User);
      const head = await userRepo.findOne({
        where: { user_id: dto.departmentHeadId },
      });
      if (!head) throw new BadRequestException('Invalid department head ID');
      existing.departmentHead = head;
    }

    if (dto.active !== undefined) existing.is_active = dto.active;
    if (dto.deleted !== undefined) existing.is_deleted = dto.deleted;

    existing.updated_at = new Date();

    const saved = await repo.save(existing);
    await this.dropdownCache.invalidate(DROPDOWN.DEPARTMENT);
    await this.redisService.delByPattern('organization-deparments:*');
    await this.redisService.delByPattern('organization-designation:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

    return {
      success: true,
      message: 'Department updated successfully',
      data: saved,
    };
  }

  async deleteDepartments(deleteDepartmentsDto: DeleteDepartmentsDto) {
    const { departmentId } = deleteDepartmentsDto;

    if (!departmentId) {
      throw new BadRequestException('No department ID provided');
    }

    const departmentRepository = this.dataSource.getRepository(Department);
    const designationRepository = this.dataSource.getRepository(Designations);

    const department = await departmentRepository.findOne({
      where: { department_id: departmentId },
    });

    if (!department) {
      throw new HttpException(
        {
          status: HttpStatus.NOT_FOUND,
          message: 'No matching department found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // In-use check (unscoped): active designations or active employees in this department
    const activeDesignationCount = await designationRepository.count({
      where: { parent_department: departmentId, is_active: 1, is_deleted: 0 },
    });
    const departmentEmployeeCount = await this.dataSource
      .getRepository(User)
      .count({
        where: { department_id: departmentId, is_active: 1, is_deleted: 0 },
      });
    if (activeDesignationCount > 0 || departmentEmployeeCount > 0) {
      throw new BadRequestException(
        'Department is in use and cannot be deleted (it may be used in other branches).',
      );
    }

    // Find inactive, non-deleted designations under this department
    const inactiveDesignations = await designationRepository.find({
      where: {
        parent_department: departmentId,
        is_active: 0,
        is_deleted: 0,
      },
    });

    // Check that no employees are assigned to these designations
    for (const designation of inactiveDesignations) {
      const employeeCount = await this.dataSource.getRepository(User).count({
        where: {
          designation_id: designation.designation_id,
          is_deleted: 0,
        },
      });

      if (employeeCount > 0) {
        throw new BadRequestException(
          `Cannot delete department "${department.department_name}" because inactive designation "${designation.designation_name}" has ${employeeCount} employee(s) assigned.`,
        );
      }
    }

    // Soft-delete the inactive designations
    if (inactiveDesignations.length > 0) {
      for (const designation of inactiveDesignations) {
        designation.is_active = 0;
        designation.is_deleted = 1;
      }

      await designationRepository.save(inactiveDesignations);
    }

    // Soft-delete the department
    department.is_active = 0;
    department.is_deleted = 1;

    await departmentRepository.save(department);

    // Invalidate caches
    await this.dropdownCache.invalidate(DROPDOWN.DEPARTMENT);
    await this.dropdownCache.invalidate(DROPDOWN.DESIGNATION);

    await this.redisService.delByPattern('organization-deparments:*');
    await this.redisService.delByPattern('organization-designation:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

    return {
      status: HttpStatus.OK,
      message: `Department "${department.department_name}" and its inactive designations have been deactivated and marked as deleted.`,
    };
  }

  async disableDepartment(departmentStatusDto: DeleteDepartmentsDto) {
    const { departmentId } = departmentStatusDto;

    // Fetch the ownership status data to ensure it exists
    const existingDepartment = await this.departmentRepository.findOne({
      where: { department_id: departmentId },
    });

    if (!existingDepartment) {
      throw new HttpException(
        {
          status: HttpStatus.NOT_FOUND,
          message: `Ownership status with ID ${departmentId} not found`,
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // check deginations
    const designationCount = await this.dataSource
      .getRepository(Designations)
      .count({
        where: {
          parent_department: departmentId,
          is_deleted: 0,
          is_active: 1,
        },
      });

    if (designationCount > 0) {
      throw new BadRequestException(
        `Cannot disable department "${existingDepartment.department_name}" because it has ${designationCount} designation(s).`,
      );
    }

    // Unscoped in-use check: active employees in this department (designations checked above)
    const departmentEmployeeCount = await this.dataSource
      .getRepository(User)
      .count({
        where: { department_id: departmentId, is_active: 1, is_deleted: 0 },
      });
    if (departmentEmployeeCount > 0) {
      throw new BadRequestException(
        `Cannot disable department "${existingDepartment.department_name}" because it has ${departmentEmployeeCount} employee(s).`,
      );
    }

    // Set the ownership status as inactive and deleted
    existingDepartment.is_active = 0;

    // Save the updated ownership status
    await this.departmentRepository.save(existingDepartment);
    await this.dropdownCache.invalidate(DROPDOWN.DEPARTMENT);
    await this.redisService.delByPattern('organization-deparments:*');
    await this.redisService.delByPattern('organization-designation:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');
    return {
      status: HttpStatus.OK,
      message: `Ownership status with ID ${departmentId} has been disabled`,
    };
  }

  async enableDepartment(departmentStatusDto: DeleteDepartmentsDto) {
    const { departmentId } = departmentStatusDto;

    // Fetch the ownership status data to ensure it exists
    const existingOwnershipStatus = await this.departmentRepository.findOne({
      where: { department_id: departmentId },
    });

    if (!existingOwnershipStatus) {
      throw new HttpException(
        {
          status: HttpStatus.NOT_FOUND,
          message: `Ownership status with ID ${departmentId} not found`,
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // Check if an active department with this name already exists

    const activeDuplicate = await this.departmentRepository.findOne({
      where: {
        department_name: existingOwnershipStatus.department_name,
        is_deleted: 0,
      },
    });

    if (
      activeDuplicate &&
      activeDuplicate.department_id !== existingOwnershipStatus.department_id
    ) {
      throw new BadRequestException(
        `Cannot enable department: an active department named "${existingOwnershipStatus.department_name}" already exists.`,
      );
    }

    // Set the ownership status as active and not deleted
    existingOwnershipStatus.is_active = 1;
    existingOwnershipStatus.is_deleted = 0;

    // Save the updated ownership status
    await this.departmentRepository.save(existingOwnershipStatus);
    await this.dropdownCache.invalidate(DROPDOWN.DEPARTMENT);
    await this.redisService.delByPattern('organization-deparments:*');
    await this.redisService.delByPattern('organization-designation:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

    return {
      status: HttpStatus.OK,
      message: `Ownership status with ID ${departmentId} has been enabled`,
    };
  }
}
