import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
import { DropdownCacheService } from 'src/common/redis/dropdown-cache.service';
import { DROPDOWN } from 'src/common/redis/dropdown-entities';
import { RedisService } from 'src/common/redis/redis.service';
import { escapeLike } from 'src/common/utils/like';
import { DeleteDesignationsDto } from '../dto/delete-degination-dto';
import { CreateDesignationDto } from '../dto/designation.dto';
import { Department } from '../entity/department.entity';
import { Designations } from '../entity/designations.entity';
import { User } from '../entity/organizational-user.entity';
import { DesignationsConfig } from '../public_schema_entity/designations-config.entity';

/** Designations and their dropdowns. */
@Injectable()
export class DesignationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly dropdownCache: DropdownCacheService,

    @InjectRepository(Designations)
    private readonly designationsRepository: Repository<Designations>,
  ) {}

  // DEPARTMENT AND DEGINATIONS

  async fetchDesignationsconfig(department_name?: string): Promise<any> {
    try {
      const query = this.dataSource
        .getRepository(DesignationsConfig)
        .createQueryBuilder('d')
        .leftJoin('d.parentDepartment', 'dept')
        .where('d.is_active = :isActive', { isActive: true })
        .andWhere('d.is_deleted = :isDeleted', { isDeleted: false });

      if (department_name) {
        query.andWhere(
          'TRIM(LOWER(dept.department_name)) = TRIM(LOWER(:department_name))',
          { department_name },
        );
      }

      const result = await query.getMany();

      return {
        status: 'success',
        message: 'public designations retrieved successfully.',
        data: result || [],
      };
    } catch (error) {
      throw new BadRequestException(
        `Error fetching public designations types: ${safeErrorMessage(error)}`,
      );
    }
  }

  async fetchOrganizationDesignation(searchQuery: string = ''): Promise<any> {
    try {
      // REDIS

      // ======================
      // Redis Cache Key
      // ======================

      const cacheKey = `organization-designation:${searchQuery}`;

      // ======================
      // Check Redis Cache
      // ======================
      const cached = await this.redisService.get(cacheKey);

      if (cached) {
        return cached;
      }

      const queryBuilder = this.dataSource
        .getRepository(Designations)
        .createQueryBuilder('designation')
        .leftJoin(
          'users',
          'user',
          'user.designation_id = designation.designation_id AND user.is_deleted = 0',
        )
        .leftJoin('designation.parentDepartment', 'parentDepartment')
        .select([
          'designation.designation_id',
          'designation.designation_name',
          'designation.desg_description',
          'designation.is_active',
          'designation.is_deleted',
          'designation.created_at',
          'designation.updated_at',
          'designation.parent_department',
          'parentDepartment.department_name',
          'COUNT(user.user_id) AS user_count',
        ])
        .where('designation.is_deleted = :isDeleted', { isDeleted: 0 })
        // ✅ Include all selected non-aggregated columns in GROUP BY
        .groupBy('designation.designation_id')
        .addGroupBy('designation.designation_name')
        .addGroupBy('designation.desg_description')
        .addGroupBy('designation.is_active')
        .addGroupBy('designation.is_deleted')
        .addGroupBy('designation.created_at')
        .addGroupBy('designation.updated_at')
        .addGroupBy('designation.parent_department')
        .addGroupBy('parentDepartment.department_id')
        .addGroupBy('parentDepartment.department_name');

      if (searchQuery?.trim()) {
        queryBuilder.andWhere('designation.designation_name ILIKE :search', {
          search: `%${escapeLike(searchQuery)}%`,
        });
      }

      const { raw, entities } = await queryBuilder
        .orderBy('designation.designation_name', 'ASC')
        .getRawAndEntities();

      const response = entities.map((designation, index) => ({
        ...designation,
        user_count: Number(raw[index]?.user_count || 0),
        canDelete: Number(raw[index]?.user_count || 0) === 0,
        canDeactivate: Number(raw[index]?.user_count || 0) === 0,
        parent_department_name:
          designation.parentDepartment?.department_name ?? null,
        created_at: raw[index]?.created_at || null,
        updated_at: raw[index]?.updated_at || null,
      }));

      const finalresponse = {
        status: 'success',
        message:
          response.length > 0
            ? 'Designation retrieved successfully.'
            : 'No designations found.',
        data: response,
        total: response.length,
      };

      // ======================
      // Save To Redis
      // ======================
      await this.redisService.set(
        cacheKey,
        finalresponse,
        300, // 5 minutes
      );

      return finalresponse;
    } catch (error) {
      console.error(error);
      throw new BadRequestException(
        `Error fetching designations: ${safeErrorMessage(error)}`,
      );
    }
  }

  async fetchOrganizationDesignationsDropdown(
    searchQuery: string = '',
  ): Promise<any> {
    return this.dropdownCache.getOrSet(
      DROPDOWN.DESIGNATION,
      { variant: 'all', searchQuery },
      async () => {
        try {
          const result = await this.dataSource
            .createQueryBuilder()
            .select([
              'd.designation_id AS designation_id',
              'd.designation_name AS designation_name',
            ])
            .from(Designations, 'd')
            .where('d.is_deleted = 0')
            .andWhere('d.is_active = 1')
            .andWhere(
              searchQuery ? 'd.designation_name ILIKE :search' : 'TRUE',
              {
                search: `%${escapeLike(searchQuery)}%`,
              },
            )
            .orderBy('d.designation_name', 'ASC')
            .getRawMany();

          return {
            status: 'success',
            message: 'Designations retrieved successfully.',
            data: result,
          };
        } catch (error) {
          console.error(error);
          throw new BadRequestException(
            `Error fetching designations: ${safeErrorMessage(error)}`,
          );
        }
      },
    );
  }

  async fetchDesignationsByDepartment(departmentId: number) {
    return this.dropdownCache.getOrSet(
      DROPDOWN.DESIGNATION,
      { variant: 'byDepartment', departmentId },
      async () => {
        try {
          const result = await this.dataSource
            .createQueryBuilder()
            .select([
              'd.designation_id AS designation_id',
              'd.designation_name AS designation_name',
            ])
            .from(Designations, 'd')
            .where('d.is_deleted = 0')
            .andWhere('d.is_active = 1')
            .andWhere('d.parent_department = :deptId', { deptId: departmentId }) // FIXED HERE
            .orderBy('d.designation_name', 'ASC')
            .getRawMany();

          return {
            status: 'success',
            message: 'Designations fetched successfully.',
            data: result,
          };
        } catch (error) {
          console.error(error);
          throw new BadRequestException(
            `Error fetching designations: ${safeErrorMessage(error)}`,
          );
        }
      },
    );
  }

  async createDesignations(
    CreateDesignationDto: CreateDesignationDto,
  ): Promise<any> {
    const {
      newDesignationNames = [],
      existingDesignationNames = [],
      departmentId,
      desg_description,
    } = CreateDesignationDto;

    // ✅ Trim names
    const trimmedNewNames = newDesignationNames.map((name) => name.trim());
    const trimmedExistingNames = existingDesignationNames.map((name) =>
      name.trim(),
    );

    const designationNamesToProcess = [
      ...trimmedExistingNames,
      ...trimmedNewNames,
    ];

    if (designationNamesToProcess.length === 0) {
      return { success: false, message: 'No designations provided' };
    }

    const numericOnlyName = designationNamesToProcess.find((name) => {
      const trimmedName = name.trim();
      return trimmedName !== '' && Number.isFinite(Number(trimmedName));
    });
    if (numericOnlyName) {
      throw new BadRequestException(
        'Designation names cannot contain only numbers.',
      );
    }

    try {
      const designationsRepository =
        this.dataSource.getRepository(Designations);

      // 🔍 Load ALL rows (the unique constraint covers deleted rows too)
      const allDesignations = await designationsRepository.find();

      // Active names = real duplicates
      const existingNamesInDb = allDesignations
        .filter((des) => Number(des.is_deleted) === 0)
        .map((des) => des.designation_name.trim().toLowerCase());

      // Soft-deleted rows keyed by lowercase name, so they can be restored
      const deletedByName = new Map<string, any>(
        allDesignations
          .filter((des) => Number(des.is_deleted) !== 0)
          .map((des) => [des.designation_name.trim().toLowerCase(), des]),
      );

      const seen = new Set<string>();
      const skippedNames: string[] = [];
      const newDesignationsToSave: any[] = [];
      const designationsToRestore: any[] = [];

      for (const name of designationNamesToProcess) {
        if (!name) continue;

        const lowerTrimmed = name.toLowerCase();
        const isDuplicate =
          existingNamesInDb.includes(lowerTrimmed) || seen.has(lowerTrimmed);

        if (isDuplicate) {
          skippedNames.push(name);
          continue;
        }

        seen.add(lowerTrimmed);

        const deletedRow = deletedByName.get(lowerTrimmed);

        if (deletedRow) {
          // Same name was soft-deleted: bring it back with the new values
          deletedRow.designation_name = name;
          deletedRow.is_deleted = 0;
          deletedRow.is_active = 1;
          deletedRow.parent_department = departmentId || null;
          deletedRow.desg_description = desg_description?.trim() || '';
          designationsToRestore.push(deletedRow);
        } else {
          newDesignationsToSave.push({
            designation_name: name,
            parent_department: departmentId || null,
            desg_description: desg_description?.trim() || '',
          });
        }
      }

      const savedDesignations: any[] = [];

      if (designationsToRestore.length > 0) {
        const restored = await designationsRepository.save(
          designationsToRestore,
        );
        savedDesignations.push(...restored);
      }

      if (newDesignationsToSave.length > 0) {
        const created = await designationsRepository.save(
          newDesignationsToSave,
        );
        savedDesignations.push(...created);
      }

      if (savedDesignations.length > 0) {
        await this.dropdownCache.invalidate(DROPDOWN.DESIGNATION);

        await this.redisService.delByPattern('organization-designation:*');
        await this.redisService.delByPattern('organization-deparments:*');
        await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

        return {
          success: true,
          message: skippedNames.length
            ? `${savedDesignations.length} designation(s) added. Skipped (already exist): ${skippedNames.join(', ')}`
            : 'New designations added',
          data: savedDesignations,
          skipped: skippedNames,
        };
      }

      return {
        success: false,
        message: `Already exist: ${skippedNames.join(', ')}`,
        skipped: skippedNames,
      };
    } catch (error) {
      console.error('Error saving designations:', error);
      throw new BadRequestException('Error saving designations.');
    }
  }

  async editDesignation(
    designationId: number,
    newName: string,
    newDescription: string,
    departmentId: number,
  ): Promise<any> {
    if (!designationId || !newName?.trim()) {
      throw new BadRequestException('Invalid designation ID or name');
    }

    const designationRepo = this.dataSource.getRepository(Designations);
    const departmentRepo = this.dataSource.getRepository(Department);

    const existing = await designationRepo.findOneBy({
      designation_id: designationId,
    });
    if (!existing) throw new BadRequestException('Designation not found');

    const nameExists = await designationRepo
      .createQueryBuilder('d')
      .where('LOWER(d.designation_name) = LOWER(:name)', {
        name: newName.trim(),
      })
      .andWhere('d.designation_id != :id', { id: designationId })
      .getOne();
    if (nameExists)
      throw new BadRequestException('Designation name already in use');

    existing.parent_department = departmentId;

    existing.designation_name = newName.trim();
    existing.desg_description = newDescription?.trim() || null;

    const updated = await designationRepo.save(existing);
    await this.dropdownCache.invalidate(DROPDOWN.DESIGNATION);
    await this.redisService.delByPattern('organization-designation:*');
    await this.redisService.delByPattern('organization-deparments:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

    return {
      success: true,
      message: 'Designation updated successfully',
      data: updated,
    };
  }

  async deleteDesignation(deleteDesignationDto: DeleteDesignationsDto) {
    const { designation_id } = deleteDesignationDto;

    if (!designation_id) {
      throw new BadRequestException('No designation ID provided');
    }

    const designation = await this.designationsRepository.findOne({
      where: { designation_id },
    });

    if (!designation) {
      throw new HttpException(
        {
          status: HttpStatus.NOT_FOUND,
          message: 'Designation not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    const employeeCount = await this.dataSource.getRepository(User).count({
      where: { designation_id, is_deleted: 0 },
    });

    if (employeeCount > 0) {
      throw new BadRequestException(
        `Cannot delete designation '${designation.designation_name}' because it has ${employeeCount} employee(s) assigned.`,
      );
    }

    // Perform soft delete
    designation.is_active = 0;
    designation.is_deleted = 1;

    await this.designationsRepository.save(designation);
    await this.dropdownCache.invalidate(DROPDOWN.DESIGNATION);
    await this.redisService.delByPattern('organization-designation:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

    return {
      status: HttpStatus.OK,
      message: `Designation '${designation.designation_name}' has been deactivated and marked as deleted`,
    };
  }

  async disableDesignation(
    designationStatusDto: DeleteDesignationsDto,
  ) {
    const { designation_id } = designationStatusDto;

    // Fetch the ownership status data to ensure it exists
    const existingOwnershipStatus = await this.designationsRepository.findOne({
      where: { designation_id },
    });

    if (!existingOwnershipStatus) {
      throw new HttpException(
        {
          status: HttpStatus.NOT_FOUND,
          message: `Ownership status with ID ${designation_id} not found`,
        },
        HttpStatus.NOT_FOUND,
      );
    }

    const employeeCount = await this.dataSource.getRepository(User).count({
      where: { designation_id, is_deleted: 0 },
    });

    if (employeeCount > 0) {
      throw new BadRequestException(
        `Cannot disable designation '${existingOwnershipStatus.designation_name}' because it has ${employeeCount} employee(s) assigned.`,
      );
    }

    // Set the ownership status as inactive and deleted
    existingOwnershipStatus.is_active = 0;

    // Save the updated ownership status
    await this.designationsRepository.save(existingOwnershipStatus);
    await this.dropdownCache.invalidate(DROPDOWN.DESIGNATION);
    await this.redisService.delByPattern('organization-designation:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');

    return {
      status: HttpStatus.OK,
      message: `Ownership status with ID ${designation_id} has been disabled`,
    };
  }

  async enableDesignation(
    designationStatusDto: DeleteDesignationsDto,
  ) {
    const { designation_id } = designationStatusDto;

    // Fetch the ownership status data to ensure it exists
    const existingOwnershipStatus = await this.designationsRepository.findOne({
      where: { designation_id },
    });

    if (!existingOwnershipStatus) {
      throw new HttpException(
        {
          status: HttpStatus.NOT_FOUND,
          message: `Ownership status with ID ${designation_id} not found`,
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // Set the ownership status as inactive and deleted
    existingOwnershipStatus.is_active = 1;
    existingOwnershipStatus.is_deleted = 0;

    // Save the updated ownership status
    await this.designationsRepository.save(existingOwnershipStatus);
    await this.dropdownCache.invalidate(DROPDOWN.DESIGNATION);
    await this.redisService.delByPattern('organization-designation:*');
    await this.redisService.delByPattern('orgnizationprofile-getcounts:*');
    return {
      status: HttpStatus.OK,
      message: `Ownership status with ID ${designation_id} has been enabled`,
    };
  }
}
