import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { DataSource, LessThan, MoreThan, Repository } from 'typeorm';
import { applyBranchFilter } from 'src/branch-access/branch-access';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
import { RedisService } from 'src/common/redis/redis.service';
import { buildListCacheKey } from 'src/utils/cache-service-helper';
import { UpdateOrganizationalProfileDto } from './dto/create-organizational-profile.dto';
import { OrganizationResponseDto } from './dto/organization-response.dto';
import { OrganizationalProfile } from './entity/organizational-profile.entity';
import { OrgStat } from './entity/orgnization-stats.entity';
import { branchScopeKey } from './profile-helpers';
import { IndustryTypes } from './public_schema_entity/industry-types.entity';

/** Organization profile, counts and trends. */
@Injectable()
export class OrganizationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,

    @InjectRepository(OrgStat)
    private readonly orgStatRepository: Repository<OrgStat>,
  ) {}

  async getCounts(
    branchIds: number[] = [],
    schema: any,
    register_user_login: any,
  ): Promise<any> {
    const counts = {
      users: 0,
      departments: 0,
      branches: 0,
    };

    // REDIS IMPLEMENT
    // ======================
    // Redis Cache Key
    // ======================

    const cacheKey = buildListCacheKey({
      prefix: `orgnizationprofile-getcounts:${branchScopeKey(branchIds)}:*`,
      schema: schema,
      login_user_id: register_user_login,
    });

    // const cacheKey = `orgnizationprofile-getcounts:*`;

    // ======================
    // Check Redis Cache
    // ======================
    const cached = await this.redisService.get(cacheKey);

    // const cached =null

    if (cached) {
      if (cached != null) {
        return cached;
      }
      // return cached
    }

    // users — branch filtered
    try {
      const userQb = this.dataSource
        .getRepository('users')
        .createQueryBuilder('user')
        .where('user.is_active = :isActive', { isActive: 1 });

      applyBranchFilter({ qb: userQb, entityKey: 'User', branchIds });

      counts.users = await userQb.getCount();
    } catch (error) {
      console.error('Error fetching user count:', error.message);
    }

    // departments — NO branch filter
    try {
      counts.departments = await this.dataSource
        .getRepository('departments')
        .createQueryBuilder('department')
        .where('department.is_active = :isActive', { isActive: 1 })
        .getCount();
    } catch (error) {
      console.error('Error fetching department count:', error.message);
    }
    // branches — branch filtered
    try {
      const branchQb = this.dataSource
        .getRepository('branches')
        .createQueryBuilder('branch')
        // Inactive branches are counted too; only deleted ones are left out.
        .where('branch.is_deleted = :isDeleted', { isDeleted: 0 });

      applyBranchFilter({ qb: branchQb, entityKey: 'Branch', branchIds });

      counts.branches = await branchQb.getCount();
    } catch (error) {
      console.error('Error fetching branch count:', error.message);
    }

    const response = {
      status: 'success',
      message: 'Counts retrieved successfully.',
      data: counts,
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
  }

  async updateOrgainzationProfileValues(
    dto: UpdateOrganizationalProfileDto,
    organization_Id: number,
  ) {
    // // ======================
    // // Manual error testing
    // // ======================
    // throw new HttpException(
    //   'Manual error: Organization profile update failed.',
    //   HttpStatus.BAD_REQUEST,
    // );

    const {
      alternative_contact,
      mobile_number,
      established_date,
      organization_profile_id,
      user_id,
      ...updates
    } = dto;

    // console.log('UpdateOrganizationalProfileDto', dto);

    // Fetch existing org
    const organization = await this.dataSource
      .getRepository(OrganizationalProfile)
      .findOne({ where: { tenant_org_id: organization_Id } });

    if (!organization) {
      throw new Error('Organization profile not found.');
    }

    organization.mobile_number = mobile_number;
    if (established_date) {
      organization.established_date = new Date(established_date);
    }

    if (!organization) {
      throw new Error('Organization profile not found.');
    }

    // Fields to update normally
    const orgUpdates = [
      'organization_name',
      'industry_type_name',
      'gst_no',
      'pan_number',
      'mobile_number',
      'org_alt_contact_number',
      'email',
      'website_url',
      'financial_year',
      'esi_number',
      'pf_number',
      'lin_number',
      'tan_number',
      'base_currency',
      'time_zone',
      'city',
      'country',
      'pincode',
      'state',
      'dateformat',
      'alternative_contact',
      // 'organization_email',
      'established_date',
      'street',
      'landmark',
      'billingContactName',
      'billingContactEmail',
      'billingContactPhone',
      'customThemeColor',
      'themeMode',
    ];

    for (const key of orgUpdates) {
      if (updates[key] !== undefined) {
        if (key === 'pincode') {
          organization.pincode =
            updates.pincode && !isNaN(Number(updates.pincode))
              ? Number(updates.pincode)
              : null;
        } else {
          organization[key] = updates[key];
        }
      }
    }

    // ✅ Apply logo if present or explicitly set to null in dto
    if (updates.logo !== undefined) {
      organization.logo = updates.logo;
      organization.org_profile_image_address = updates.logo;
    }

    await this.dataSource
      .getRepository(OrganizationalProfile)
      .save(organization);

    // ========================
    // Clear Organization Cache
    // ========================
    await this.redisService.delByPattern('organization-profile:*');
    // console.log('organization-profile cache cleared');

    return {
      message: 'Organization profile and user data updated successfully.',
      organization,
    };
  }

  async fetchIndustryTypes(): Promise<any> {
    try {
      const result = await this.dataSource
        .getRepository(IndustryTypes)
        .createQueryBuilder('industry')
        .where('industry.is_active = :isActive', { isActive: true })
        .andWhere('industry.is_deleted = :isDeleted', { isDeleted: false })
        .getMany();

      if (!result || result.length === 0) {
        throw new BadRequestException(
          'No organizational profiles found with the specified criteria.',
        );
      }

      // Format the response for REST API
      return {
        status: 'success',
        message: 'Industry types retrieved successfully.',
        data: result,
      };
    } catch (error) {
      console.error(error);
      throw new BadRequestException(
        `Error fetching industry types: ${safeErrorMessage(error)}`,
      );
    }
  }

  getLogoAsBase64(logoPath: string): string | null {
    try {
      const relativePath = logoPath.replace('/uploads', 'uploads'); // convert to FS path
      const filePath = join(process.cwd(), relativePath);

      if (!existsSync(filePath)) return null;

      const fileBuffer = readFileSync(filePath);
      const ext = filePath.split('.').pop()?.toLowerCase();
      const mime = ext === 'jpg' ? 'jpeg' : ext; // fix jpg → jpeg

      return `data:image/${mime};base64,${fileBuffer.toString('base64')}`;
    } catch (err) {
      console.error('Failed to convert logo to base64:', err);
      return null;
    }
  }

  async fetchOrganizationalProfile(dto: any): Promise<any> {
    try {
      // ======================
      // Redis Cache Key
      // ======================

      // const cacheKey = 'organization-profile';
      const cacheKey = buildListCacheKey({
        prefix: 'organization-profile',

        schema: dto.schema,

        login_user_id: dto.login_user_id,
      });

      // ======================
      // Check Redis Cache
      // ======================
      const cached = await this.redisService.get(cacheKey);

      if (cached) {
        return cached;
      }

      const result = await this.dataSource
        .getRepository(OrganizationalProfile)
        .createQueryBuilder('organization')
        .leftJoin(
          'organization.users',
          'user',
          'user.is_primary_user = :isPrimary',
          { isPrimary: 'Y' },
        )
        .leftJoin('organization.industry_type', 'industry_type')
        .leftJoin('user.user_designation', 'designation')
        .leftJoin('user.user_role', 'role')
        .select([
          'organization.organization_profile_id',
          'organization.org_name',
          'organization.mobile_number',
          'organization.email',
          'organization.organization_address',
          'organization.street',
          'organization.city',
          'organization.state',
          'organization.pincode',
          'organization.landmark',
          'organization.country',
          'organization.established_date',
          'organization.website_url',
          'organization.financial_year',
          'organization.base_currency',
          'organization.dateformat',
          'organization.time_zone',
          'organization.gst_no',
          'organization.logo',
          'organization.org_profile_image_address',

          'organization.billingContactName',
          'organization.billingContactPhone',
          'organization.billingContactEmail',

          'organization.themeMode',
          'organization.customThemeColor',

          'user.user_id',
          'user.first_name',
          'user.last_name',
          'user.phone_number',
          'user.users_business_email',
          'user.department_id',
          'user.designation_id',
          'user.role_id',
          'user.organization_id',

          'designation.designation_name',

          'role.role_name',

          'industry_type.industryName',
        ])

        .getOne();

      if (!result) {
        throw new BadRequestException(
          'No organizational profiles found with the specified criteria.',
        );
      }

      const logoPath = result.logo ?? result.org_profile_image_address ?? null;

      const logoPreviewBase64 = logoPath
        ? this.getLogoAsBase64(logoPath)
        : null;

      const primaryUser = result.users?.[0];

      // console.log("orgnization-profile:result", result)

      const data: OrganizationResponseDto = {
        organization_profile_id: result.organization_profile_id,

        user_id: primaryUser?.user_id ?? null,

        industry_type_id: result.industry_type_id ?? null,

        department_id: primaryUser?.department_id ?? null,

        designation_id: primaryUser?.designation_id ?? null,

        role_id: primaryUser?.role_id ?? null,

        role_name: primaryUser?.user_role?.role_name ?? null,

        organization_id: primaryUser?.organization_id ?? null,

        organizationName: result.org_name ?? null,

        contactNumber:
          result.mobile_number ?? primaryUser?.phone_number ?? null,

        email: result.email ?? primaryUser?.users_business_email ?? null,

        hqAddress: result.organization_address ?? null,

        hqAddressFields: {
          street: result.street ?? null,
          city: result.city ?? null,
          state: result.state ?? null,
          postalCode: result.pincode ?? null,
          landmark: result.landmark ?? null,
          country: result.country ?? null,
        },

        industryType: result.industry_type?.industryName ?? null,

        establishedDate: result.established_date
          ? new Date(result.established_date).toISOString().split('T')[0]
          : null,

        website: result.website_url ?? null,

        financialYear: result.financial_year ?? null,

        baseCurrency: result.base_currency ?? null,

        dateFormat: result.dateformat ?? null,

        timeZone: result.time_zone ?? null,

        gstNumber: result.gst_no ?? null,

        primaryContactName:
          `${primaryUser?.first_name ?? ''} ${primaryUser?.last_name ?? ''}`.trim() ||
          null,

        primaryContactEmail: primaryUser?.users_business_email ?? null,

        primaryContactPhone: primaryUser?.phone_number ?? null,

        primaryContactRole:
          primaryUser?.user_designation?.designation_name ?? null,

        billingContactName: result.billingContactName ?? null,

        billingContactEmail: result.billingContactEmail ?? null,

        billingContactPhone: result.billingContactPhone ?? null,

        themeMode: result.themeMode ?? null,

        customThemeColor: result.customThemeColor ?? null,

        logo: result.logo ?? result.org_profile_image_address ?? null,

        logoPreviewBase64,
      };

      // console.log("orgnization-profile:data", data)

      const response = {
        status: 'success',
        message: 'Organizational profiles retrieved successfully.',
        data,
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
      if (error instanceof BadRequestException) {
        throw error;
      }

      console.error(
        'Error fetching organizational profiles:',
        error?.message,
        error?.stack,
      );

      throw new InternalServerErrorException(
        'An error occurred while fetching organizational profiles.',
      );
    }
  }

  // Org Stats Trends

  async recordMetric(metric: string, value: number) {
    return this.orgStatRepository.save({
      metric,
      value,
    });
  }

  async getWeeklyOverview() {
    const metrics = [
      'total_users',
      'total_branches',
      'total_departments',
    ];

    const result: Record<string, any> = {};
    const now = new Date();
    const thisWeekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    for (const metric of metrics) {
      const thisWeek = await this.orgStatRepository.findOne({
        where: {
          metric,
          recorded_at: MoreThan(thisWeekStart),
        },
        order: { recorded_at: 'DESC' },
      });

      const lastWeek = await this.orgStatRepository.findOne({
        where: {
          metric,
          recorded_at: LessThan(thisWeekStart),
        },
        order: { recorded_at: 'DESC' },
      });

      const latestValue = thisWeek?.value ?? 0;
      const prevValue = lastWeek?.value ?? 0;

      let trend: 'up' | 'down' | 'stable' = 'stable';
      let percent = 0;

      if (prevValue > 0) {
        percent = ((latestValue - prevValue) / prevValue) * 100;
      } else if (latestValue > 0) {
        percent = 100; // first growth spike
      }

      if (percent > 0) trend = 'up';
      else if (percent < 0) trend = 'down';

      result[metric] = {
        value: latestValue,
        trend,
        percentage: Math.round(percent),
      };
    }

    return result;
  }
}
