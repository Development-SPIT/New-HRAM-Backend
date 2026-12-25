import { billingFeatureId } from 'src/common/config/billing-product';
import { requireAuthContext } from 'src/common/session/special-permission';
import { Public } from '../auth/public.decorator';
import { InternalApiKeyGuard } from '../auth/internal-api-key.guard';
import { RequirePermission } from '../auth/require-permission.decorator';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  ForbiddenException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { authCookieOptions } from 'src/common/config/cookie.config';
import { decrypt } from 'src/common/encryption_decryption/crypto-utils';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DeleteDesignationsDto } from './dto/delete-degination-dto';
import { DeleteDepartmentsDto } from './dto/delete-department-dto';
import { CreateDepartmentsDto } from './dto/department.dto';
import { CreateDesignationDto } from './dto/designation.dto';
import { EditDepartmentDto } from './dto/update-dept.dto';
import { OrganizationService } from './organizational-profile.service';
import { BranchService } from './services/branch.service';
import { DepartmentService } from './services/department.service';
import { DesignationService } from './services/designation.service';
import { OrganizationUserService } from './services/organization-user.service';
import { UserPasswordService } from './services/user-password.service';
import { UserProfileService } from './services/user-profile.service';
import { UserImportExportService } from './services/user-import-export.service';
import { InAppNotificationService } from './services/in-app-notification.service';
import { BillingRestrictionService } from './services/billing-restriction.service';
import {
  requireId,
  validateDesignationPayload,
  validateUserIds,
  validateUserPayload,
} from './user-payload.validation';
import { parseMarkReadIds } from './mark-read-ids';

// multer configuration
import { FileInterceptor } from '@nestjs/platform-express';
import {
  TenantFileInterceptor,
  tempDiskStorage,
} from 'src/common/upload/tenant-file.interceptor';
import {
  deleteStoredFile,
  getVerifiedOrgId,
  saveTenantBuffer,
} from 'src/common/upload/tenant-uploads';

const ORG_LOGO_MAX_BYTES = 5 * 1024 * 1024;
const USER_PROFILE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_EXTENSIONS = ['png', 'jpg', 'webp', 'gif', 'svg'];
import { ListViewDto } from 'src/common/listviewDTO/list-view.dto';
import { RestrictionUIUtil } from 'src/common/restriction/restriction-ui-util';
import { getOrganizationMetadata } from 'src/common/utils/tendant_and_schema.helper';
import { CreateNotificationDto } from './dtos/notificaiton.dto';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
@Controller('organizational-profile')
export class OrganizationalProfileController {
  constructor(
    private readonly organizationService: OrganizationService,
    private readonly branchService: BranchService,
    private readonly departmentService: DepartmentService,
    private readonly designationService: DesignationService,
    private readonly userService: OrganizationUserService,
    private readonly userPasswordService: UserPasswordService,
    private readonly userProfileService: UserProfileService,
    private readonly userImportExportService: UserImportExportService,
    private readonly notificationService: InAppNotificationService,
    private readonly billingRestrictionService: BillingRestrictionService,
  ) {}

  @Get('getOrganizationDesignation')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async fetchOrganizationDesignation(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') searchQuery: string = '',
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      const result =
        await this.designationService.fetchOrganizationDesignation(
          searchQuery,
        );
      return res.status(200).json({
        result,
      });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Get('getOrganizationDesignationDropdown')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async fetchOrganizationDesignationsDropdown(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') searchQuery: string = '',
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      const result =
        await this.designationService.fetchOrganizationDesignationsDropdown();
      return res.status(200).json({
        result,
      });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Get('getDesignationsByDepartment')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async fetchDesignationsByDepartment(
    @Query('department_id') departmentId: number,
    @Res() res: Response,
  ) {
    try {
      const result =
        await this.designationService.fetchDesignationsByDepartment(
          departmentId,
        );

      return res.status(200).json({
        result,
      });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Public()
  @Get('fetchindustrytype')
  // @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getIndustryTypeValues(@Req() req: Request, @Res() res: Response) {
    try {
      const result = await this.organizationService.fetchIndustryTypes();
      return res.status(200).json({
        result,
      });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Get('fetchDepartmentconfig')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getDepartmentConfigValues(
    @Req() req: Request,
    @Res() res: Response,
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') searchQuery: string = '',
  ) {
    try {
      const result = await this.departmentService.fetchDepartmentconfig(
        page,
        limit,
        searchQuery,
      );
      return res.status(200).json({ result });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Get('fetchDepartments')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getDepartmentsWithPagination(
    @Req() req: Request,
    @Res() res: Response,
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') searchQuery: string = '',
  ) {
    try {
      const result = await this.departmentService.fetchDepartments(
        page,
        limit,
        searchQuery,
      );
      return res.status(200).json({ result });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Get('fetchDesignations')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getDesignationsWithPagination(
    @Req() req: Request,
    @Res() res: Response,
    @Query('search') searchQuery: string = '',
  ) {
    try {
      const result =
        await this.designationService.fetchOrganizationDesignation(
          searchQuery,
        );
      return res.status(200).json({ result });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Post('fetchDesignationsconfig')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getDesignationsConfigValues(@Req() req: Request, @Res() res: Response) {
    try {
      const department_name = req.body?.department_name
        ? String(req.body.department_name).trim()
        : undefined;

      const result =
        await this.designationService.fetchDesignationsconfig(department_name);

      return res.status(200).json({ result });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Post('setDepartments')
  @RequirePermission('Organization Setting', 'ADD', 'Department')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async setDepartmentValues(
    @Body() createDepartmentsDto: CreateDepartmentsDto,
    @Req() req: Request,
  ) {
    try {
      const main_user_id = req.cookies.main_user_id;
      const decrypted_user_id = decrypt(main_user_id);
      const userId = Number(decrypted_user_id);

      // console.log('createDepartmentsDto', createDepartmentsDto);
      // console.log('UserId from cookie', userId);
      // console.log('createDepartmentsDto', createDepartmentsDto);
      return this.departmentService.createDepartments(
        createDepartmentsDto,
        userId,
      );
    } catch (error) {
      console.error(error);
    }
  }

  // In organizational-profile.controller.ts

  @Post('editDepartment')
  @RequirePermission('Organization Setting', 'EDIT', 'Department')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async editDepartment(
    @Query('id') id: string,
    @Body() editDto: EditDepartmentDto,
  ) {
    return this.departmentService.editDepartment(
      requireId(id, 'id'),
      editDto,
    );
  }

  // vk adding Designations
  @Post('setDesignations')
  @RequirePermission('Organization Setting', 'ADD', 'Designation')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async setDesignationsValues(
    @Body() CreateDesignationDto: CreateDesignationDto,
  ) {
    validateDesignationPayload(CreateDesignationDto);
    return this.designationService.createDesignations(CreateDesignationDto);
  }

  @Post('editDesignation')
  @RequirePermission('Organization Setting', 'EDIT', 'Designation')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async editDesignation(
    @Query('id') designationId: number,
    @Body('designation_name') designationName: string,
    @Body('desg_description') desg_description: string,
    @Body('departmentId') departmentId: number,
  ) {
    try {
      return await this.designationService.editDesignation(
        designationId,
        designationName,
        desg_description,
        departmentId,
      );
    } catch (error) {
      console.error(error);
      // Keep the specific reason (e.g. "Designation name already in use")
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Failed to edit designation.');
    }
  }

  @Post('removeDepartments')
  @RequirePermission('Organization Setting', 'DELETE', 'Department')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async removeDepartmentValues(
    @Body() deleteDepartmentsDto: DeleteDepartmentsDto,
  ) {
    return await this.departmentService.deleteDepartments(
      deleteDepartmentsDto,
    );
  }

  @Post('removeDesignation')
  @RequirePermission('Organization Setting', 'DELETE', 'Designation')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async removeDesignationValue(
    @Body() deleteDesignationDto: DeleteDesignationsDto,
  ) {
    return await this.designationService.deleteDesignation(
      deleteDesignationDto,
    );
  }

  @Get('getOrganizationDepartments')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async fetchOrganizationDeparments(
    @Query('search') searchQuery: string = '',
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      const branchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
        Number,
      );
      const result =
        await this.departmentService.fetchOrganizationDeparments(
          searchQuery,
          branchIds,
        );
      return res.status(200).json({
        result,
      });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Get('getOrganizationDepartmentsForDropdown')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async fetchOrganizationDeparmentsForDropdown(
    @Query('search') searchQuery: string = '',
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      const result =
        await this.departmentService.fetchOrganizationDepartmentsDropdown();
      return res.status(200).json({ result });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  // main categories for Dropdown
  @Get('users-for-dropdown-of-filter')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getCategoryDropdown(@Req() req: any) {
    const branchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
      Number,
    );
    const data = await this.userService.getUserDropdown(branchIds);
    return {
      success: true,
      data,
    };
  }

  // New Bckend Controllers
  @Get('fetchOrganizationProfile')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getOrganizationalProfile(@Req() req: Request, @Res() res: Response) {
    try {
      const { schema, register_login_user_id } = getOrganizationMetadata(req);

      const dto = {
        schema: schema,

        login_user_id: register_login_user_id,
      };
      const result =
        await this.organizationService.fetchOrganizationalProfile(dto);

      return res.status(200).json(result);
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }
  }

  @Post('updateOrganizationalProfile')
  @RequirePermission('Organization Setting', 'EDIT', 'Profile')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('logoPreviewBase64', {
      storage: tempDiskStorage(),
      fileFilter: (req, file, cb) => {
        const allowed = [
          'image/png',
          'image/jpeg',
          'image/jpg',
          'image/svg+xml',
        ];
        if (!allowed.includes(file.mimetype)) {
          return cb(new Error('Only PNG, JPG, JPEG, SVG files allowed'), false);
        }
        cb(null, true);
      },
      limits: {
        fileSize: ORG_LOGO_MAX_BYTES, // 5MB
      },
    }),
    TenantFileInterceptor({
      prefix: 'logo',
      allowedExtensions: ['png', 'jpg', 'svg'],
      maxBytes: ORG_LOGO_MAX_BYTES,
    }),
  )
  async updateOrgainzationProfileValues(
    @UploadedFile() logoFile: Express.Multer.File,
    @Body() payload: any,
    @Req() req,
  ) {
    let logoPath: string | null = null;
    // Option 1: Multer file (already checked and saved into this
    // organization's own folder by TenantFileInterceptor)
    if (logoFile) {
      logoPath = (logoFile as any).storedPath ?? null;
      if (!payload.is_new_image_uploaded && logoPath) {
        // The user did not ask to change the logo: do not keep a stray file.
        await deleteStoredFile(logoPath, {
          orgId: getVerifiedOrgId(req),
        });
        logoPath = null;
      }
    }

    // Option 2: Base64 logo string
    else if (
      payload.logoPreviewBase64 &&
      payload.logoPreviewBase64?.startsWith('data:image')
    ) {
      const matches = payload.logoPreviewBase64.match(
        /^data:image\/(\w+);base64,(.+)$/,
      );
      if (matches) {
        // ✅ Handle flag
        if (payload.is_new_image_uploaded) {
          const saved = await saveTenantBuffer(
            Buffer.from(matches[2], 'base64'),
            {
              orgId: getVerifiedOrgId(req),
              prefix: 'logo',
              allowedExtensions: ['png', 'jpg', 'svg'],
              maxBytes: ORG_LOGO_MAX_BYTES,
            },
          );
          logoPath = saved.storedPath;
          payload.logo = logoPath; // keep new logo
        } else {
          delete payload.logo; // do not overwrite DB
        }
      }
    }

    // Replace logo field in payload
    // Replace logo field in payload
    if (payload.is_new_image_uploaded && logoPath) {
      payload.logo = logoPath; // ✅ only update when a new logo is uploaded
    } else {
      // ✅ do not overwrite, keep DB entry as-is
      delete payload.logo;
    }

    // Continue with your mapped payload...
    // Base mapped payload (without logo)
    const mappedpayload: any = {
      organization_profile_id: payload.organization_profile_id,
      user_id: payload.user_id,
      organization_name: payload.organizationName,
      industry_type_name: payload.industryType,
      gst_no: payload.gstNumber ?? '',
      mobile_number: payload.contactNumber,
      email: payload.email ?? '',
      website_url: payload.website,
      financial_year: payload.financialYear,
      base_currency: payload.baseCurrency,
      dateformat: payload.dateFormat,
      time_zone: payload.timeZone,
      landmark: payload.hqAddressFields?.landmark,
      street: payload.hqAddressFields?.street ?? '',
      city: payload.hqAddressFields?.city ?? '',
      state: payload.hqAddressFields?.state ?? '',
      pincode:
        payload.hqAddressFields?.postalCode &&
        !isNaN(Number(payload.hqAddressFields.postalCode))
          ? Number(payload.hqAddressFields.postalCode)
          : null,
      country: payload.hqAddressFields?.country ?? '',
      organization_address: payload.hqAddress ?? '',
      established_date: payload.establishedDate
        ? new Date(payload.establishedDate)
        : undefined,
      users_designation: payload.designation_id,
      users_first_name: payload.primaryContactName?.split(' ')[0],
      users_middle_name: payload.primaryContactName?.split(' ')[1] ?? '',
      users_last_name: payload.primaryContactName?.split(' ')[2] ?? '',
      users_business_email: payload.primaryContactEmail,
      users_phone_number: payload.primaryContactPhone,
      billingContactName: payload.billingContactName,
      billingContactEmail: payload.billingContactEmail,
      billingContactPhone: payload.billingContactPhone,
      themeMode: payload.themeMode,
      customThemeColor: payload.customThemeColor,
    };

    // Check if image removal was explicitly requested or logo set to null / empty
    const isImageRemovalRequested =
      payload.is_image_removed === true ||
      payload.is_image_removed === 'true' ||
      payload.logo === null ||
      payload.logo === '' ||
      payload.org_profile_image_address === null ||
      payload.org_profile_image_address === '' ||
      payload.logoPreviewBase64 === null ||
      payload.logoPreviewBase64 === '';

    // ✅ Include logo if explicitly uploaded, or set to null if removal was requested
    if (payload.is_new_image_uploaded && logoPath) {
      mappedpayload.org_profile_image_address = logoPath;
      mappedpayload.logo = logoPath;
    } else if (isImageRemovalRequested) {
      mappedpayload.org_profile_image_address = null;
      mappedpayload.logo = null;
    }

    const organizationID = req.cookies.organization_id;
    const decryptedOrgId = decrypt(organizationID);
    if (!decryptedOrgId) {
      throw new Error('Organization ID not found in cookies');
    }

    const organization_Id = Number(decryptedOrgId);
    if (isNaN(organization_Id)) {
      throw new Error('Invalid decrypted organization ID');
    }

    const result =
      await this.organizationService.updateOrgainzationProfileValues(
        mappedpayload,
        organization_Id,
      );

    return {
      statusCode: 200,
      message: 'Update successful',
      data: result,
    };
  }

  @Get('fetchCount')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getCounts(@Req() req: any) {
    let branchIds: number[] = [];
    let schema: string | null = null;
    let register_login_user_id: any = null;

    try {
      const meta = getOrganizationMetadata(req);
      schema = meta?.schema || null;
      register_login_user_id = meta?.register_login_user_id || null;
      branchIds = meta?.branchIds || [];
    } catch (e) {
      console.warn(
        'Could not extract organization metadata from cookies in fetchCount:',
        e?.message,
      );
    }

    if (!branchIds?.length) {
      try {
        branchIds = JSON.parse(req.cookies?.branch_access || '[]').map(Number);
      } catch {
        branchIds = [];
      }
    }

    return this.organizationService.getCounts(
      branchIds,
      schema,
      register_login_user_id,
    );
  }

  @Get('pincode-state-city/:pincode')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async findPincodeviaStateAndCity(@Param('pincode') pincode: string) {
    const result =
      await this.branchService.findPincodeviaStateAndCity(pincode);

    if (result) {
      return { city: result.city, state: result.state };
    }

    return { city: '', state: '' };
  }

  @Get('overview')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getWeeklyOverview() {
    return this.organizationService.getWeeklyOverview();
  }

  // ========================================================
  // THEME PREFERANCES
  // ========================================================

  @Post('update-theme-preferences')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async updateThemePreferences(@Body() payload: any, @Req() req: any) {
    const system_user_id = req.cookies.system_user_id;
    const decrypted_system_user_id = decrypt(system_user_id.toString());

    const userId = await this.userService.getUserByPublicID(
      Number(decrypted_system_user_id),
    );

    const response = await this.userProfileService.updateThemePreferences(
      payload,
      userId,
    );

    return {
      success: true,
      message: 'Theme preferences updated successfully.',
      data: response,
    };
  }

  @Post('add-sidebar-favourite-to-login-user')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async addSidebarFavouriteToUser(
    @Body() payload: { favorites: string[] },
    @Req() req: any,
  ) {
    try {
      const main_user_id = req.cookies.main_user_id;

      const decrypted_user_id = decrypt(main_user_id);

      const userId = decrypted_user_id;
      if (!userId) throw new UnauthorizedException();

      const response = await this.userProfileService.addFavourateMenuToUser(
        payload,
        +userId,
      );

      return {
        status: 'success',
        message: 'Favorites updated successfully',
        data: response,
      };
    } catch (error) {
      console.error(error);
      throw new InternalServerErrorException('Failed to update favorites');
    }
  }

  @Get('get-sidebar-favourite-of-login-user')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getSidebarFavouriteOfLoginUser(@Req() req: any) {
    try {
      const main_user_id = req.cookies?.main_user_id;

      if (!main_user_id) {
        throw new UnauthorizedException('Missing user cookie');
      }

      const decrypted_user_id = decrypt(main_user_id);
      if (!decrypted_user_id || isNaN(+decrypted_user_id)) {
        throw new UnauthorizedException('Invalid user');
      }

      const response =
        await this.userProfileService.getFavourateMenuOfUser(
          +decrypted_user_id,
        );

      return {
        status: 'success',
        message: 'Favorites fetched successfully',
        data: response,
      };
    } catch {
      throw new InternalServerErrorException('Failed to fetch favorites');
    }
  }

  @Post('disable-department')
  @RequirePermission('Organization Setting', 'TOGGLE', 'Department')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async disableDepartment(
    @Body() departmentStatusDto: DeleteDepartmentsDto,
    @Req() req,
    @Res() res,
  ) {
    const deletedStatus = await this.departmentService.disableDepartment(
      departmentStatusDto,
    );

    return res.status(HttpStatus.OK).json({
      status: HttpStatus.OK,
      message: 'Ownership status disabled successfully',
      data: deletedStatus,
    });
  }

  @Post('enable-department')
  @RequirePermission('Organization Setting', 'TOGGLE', 'Department')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async enableDepartment(
    @Body() departmentStatusDto: DeleteDepartmentsDto,
    @Req() req,
    @Res() res,
  ) {
    const deletedStatus = await this.departmentService.enableDepartment(
      departmentStatusDto,
    );

    return res.status(HttpStatus.OK).json({
      status: HttpStatus.OK,
      message: 'Ownership status activated successfully',
      data: deletedStatus,
    });
  }

  @Post('disable-designation')
  @RequirePermission('Organization Setting', 'TOGGLE', 'Designation')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async disableDesignation(
    @Body() designationStatusDto: DeleteDesignationsDto,
    @Req() req,
    @Res() res,
  ) {
    const deletedStatus = await this.designationService.disableDesignation(
      designationStatusDto,
    );

    return res.status(HttpStatus.OK).json({
      status: HttpStatus.OK,
      message: 'Ownership status disabled successfully',
      data: deletedStatus,
    });
  }

  @Post('enable-designation')
  @RequirePermission('Organization Setting', 'TOGGLE', 'Designation')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async enableDesignation(
    @Body() designationStatusDto: DeleteDesignationsDto,
    @Req() req,
    @Res() res,
  ) {
    const deletedStatus = await this.designationService.enableDesignation(
      designationStatusDto,
    );

    return res.status(HttpStatus.OK).json({
      status: HttpStatus.OK,
      message: 'Ownership status activated successfully',
      data: deletedStatus,
    });
  }
  // Check restriction
  @Post('check-restrictions')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async checkRestrictions(
    @Req() req,
    @Body() body: { featureId: number },
    @Res() res: Response,
  ) {
    try {
      const organizationID = req.cookies.organization_id;

      const encryptedorganizationID = decrypt(organizationID);

      if (!encryptedorganizationID) {
        throw new Error('Orgnaization ID not found in cookies');
      }

      const orgId = Number(encryptedorganizationID);

      const featureId = billingFeatureId(body?.featureId);

      const data = await RestrictionUIUtil.checkRestrictionForUI(
        orgId,
        featureId,
      );

      return res.status(HttpStatus.OK).json({
        success: true,
        message: 'Restriction fetched successfully',
        data,
      });
    } catch (error) {
      return res.status(error.status || 500).json({
        success: false,
        message: safeErrorMessage(error),
      });
    }
  }

  @Post('billing-asset-org-limitations')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getBillingOrgLimitationsFromSession(
    @Req() req: any,
    @Res() res: Response,
  ) {
    try {
      const orgId = Number(
        req.authContext?.organizationId ??
          (req.cookies?.organization_id
            ? decrypt(req.cookies.organization_id)
            : 0),
      );
      const userId = Number(
        req.authContext?.systemUserId ??
          (req.cookies?.system_user_id
            ? decrypt(req.cookies.system_user_id)
            : 0),
      );

      if (!orgId || !userId) {
        return res.status(HttpStatus.UNAUTHORIZED).json({
          success: false,
          message: 'Authenticated organization or user context missing',
        });
      }

      const data =
        await this.billingRestrictionService.getBillingOrgLimitationsFromSession(
          orgId,
          userId,
        );
      return res.status(HttpStatus.OK).json(data);
    } catch (error: any) {
      const status =
        error.response?.status || error.status || HttpStatus.INTERNAL_SERVER_ERROR;
      const payload = error.response?.data || {
        success: false,
        message: safeErrorMessage(error, 'Failed to fetch organization limitations'),
      };
      return res.status(status).json(payload);
    }
  }

  @Post('billing-check-restriction-by-feature')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async checkBillingRestrictionByFeatureFromSession(
    @Req() req: any,
    @Body() body: { featureId: number },
    @Res() res: Response,
  ) {
    try {
      const orgId = Number(
        req.authContext?.organizationId ??
          (req.cookies?.organization_id
            ? decrypt(req.cookies.organization_id)
            : 0),
      );
      const featureId = billingFeatureId(body?.featureId);

      if (!orgId) {
        return res.status(HttpStatus.UNAUTHORIZED).json({
          success: false,
          message: 'Authenticated organization context missing',
        });
      }
      if (!featureId) {
        return res.status(HttpStatus.BAD_REQUEST).json({
          success: false,
          message: 'featureId is required',
        });
      }

      const data =
        await this.billingRestrictionService.checkBillingRestrictionByFeatureFromSession(
          orgId,
          featureId,
        );
      return res.status(HttpStatus.OK).json(data);
    } catch (error: any) {
      const status =
        error.response?.status || error.status || HttpStatus.INTERNAL_SERVER_ERROR;
      const payload = error.response?.data || {
        success: false,
        message: safeErrorMessage(error, 'Failed to fetch feature restriction'),
      };
      return res.status(status).json(payload);
    }
  }

  @Post('billing-asset-org-subscription-details')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getBillingOrgSubscriptionDetailsFromSession(
    @Req() req: any,
    @Res() res: Response,
  ) {
    try {
      const orgId = Number(
        req.authContext?.organizationId ??
          (req.cookies?.organization_id
            ? decrypt(req.cookies.organization_id)
            : 0),
      );
      const userId = Number(
        req.authContext?.systemUserId ??
          (req.cookies?.system_user_id
            ? decrypt(req.cookies.system_user_id)
            : 0),
      );

      if (!orgId || !userId) {
        return res.status(HttpStatus.UNAUTHORIZED).json({
          success: false,
          message: 'Authenticated organization or user context missing',
        });
      }

      const data =
        await this.billingRestrictionService.getBillingOrgSubscriptionDetailsFromSession(
          orgId,
          userId,
        );
      return res.status(HttpStatus.OK).json(data);
    } catch (error: any) {
      const status =
        error.response?.status || error.status || HttpStatus.INTERNAL_SERVER_ERROR;
      const payload = error.response?.data || {
        success: false,
        message: safeErrorMessage(error, 'Failed to fetch subscription details'),
      };
      return res.status(status).json(payload);
    }
  }

  @Post('billing-asset-restrictions')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getBillingAssetRestrictionsFromSession(
    @Req() req: any,
    @Res() res: Response,
  ) {
    try {
      const orgId = Number(
        req.authContext?.organizationId ??
          (req.cookies?.organization_id
            ? decrypt(req.cookies.organization_id)
            : 0),
      );
      const userId = Number(
        req.authContext?.systemUserId ??
          (req.cookies?.system_user_id
            ? decrypt(req.cookies.system_user_id)
            : 0),
      );

      if (!orgId || !userId) {
        return res.status(HttpStatus.UNAUTHORIZED).json({
          success: false,
          message: 'Authenticated organization or user context missing',
        });
      }

      const data =
        await this.billingRestrictionService.getBillingAssetRestrictionsFromSession(
          orgId,
          userId,
        );
      return res.status(HttpStatus.OK).json(data);
    } catch (error: any) {
      const status =
        error.response?.status || error.status || HttpStatus.INTERNAL_SERVER_ERROR;
      const payload = error.response?.data || {
        success: false,
        message: safeErrorMessage(error, 'Failed to fetch organization restrictions'),
      };
      return res.status(status).json(payload);
    }
  }
  // BRANCH (TAB)
  @Post('getOrganizationBranches')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getAllOrgBranches(@Body() dto: ListViewDto, @Req() req: any) {
    try {
      // ======================
      // BRANCH ACCESS
      // ======================
      const branchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
        Number,
      );

      const { schema, register_login_user_id } = getOrganizationMetadata(req);
      dto.schema = schema;
      dto.login_user_id = register_login_user_id;

      const result = await this.branchService.getOrganizationBranchesList(
        dto,
        branchIds,
      );

      return result;
    } catch (error) {
      console.error('Error in getAllOrgBranches:', error);
      return {
        success: false,
        message: 'An error occurred while fetching branches',
        error: safeErrorMessage(error),
      };
    }
  }

  @Post('edit-org-branch-by-id')
  @RequirePermission('Organization Setting', 'EDIT', 'Branch')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async editOrgBranchById(@Body() body: any, @Req() req: Request) {
    const organizationID = decrypt(req.cookies.organization_id);
    const system_user_id = decrypt(req.cookies.system_user_id);

    if (!organizationID)
      throw new BadRequestException('Organization ID not found');

    const organization_Id = Number(organizationID);
    if (isNaN(organization_Id))
      throw new BadRequestException('Invalid organization ID');

    if (!body.branch_id) throw new BadRequestException('Branch ID is required');

    const scopedBranchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
      Number,
    );
    this.branchService.assertBranchesWithinScope(
      [Number(body.branch_id)],
      scopedBranchIds,
    );

    const branch = await this.branchService.updateBranch1(
      Number(body.branch_id),
      body,
      organization_Id,
      +system_user_id,
      req,
    );

    return {
      statusCode: HttpStatus.OK,
      success: true,
      message: 'Branch updated successfully',
      data: branch,
    };
  }

  @Post('get-org-branch-by-id')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getOrgBranchById(
    @Body('branch_id') branchId: number,
    @Req() req: Request,
  ) {

    if (!branchId) {
      return {
        success: false,
        message: 'Branch ID is required',
        data: null,
      };
    }
    requireId(branchId, 'branch_id');

    const scopedBranchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
      Number,
    );
    this.branchService.assertBranchesWithinScope(
      [Number(branchId)],
      scopedBranchIds,
    );

    // Call your service/repository to fetch branch details
    const branch = await this.branchService.getBranchById(branchId, req);

    if (!branch) {
      return {
        success: false,
        message: 'Branch not found',
        data: null,
      };
    }

    return {
      success: true,
      message: 'Branch fetched successfully',
      data: branch,
    };
  }

  @Post('delete-org-branch')
  @RequirePermission('Organization Setting', 'DELETE', 'Branch')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async deleteOrgBranch(@Body() body: any, @Req() req: Request, @Res() res) {
    try {
      // ✅ 1️⃣ Get organization_id from cookies and decrypt
      const encryptedOrgId = req.cookies.organization_id;
      const organizationId = decrypt(encryptedOrgId);

      if (!organizationId) {
        return res.status(HttpStatus.BAD_REQUEST).json({
          success: false,
          message: 'Organization ID not found in cookies',
        });
      }

      // ✅ 2️⃣ Normalize branch IDs to array (supports isSelectAll bulk payload)
      let branchIds: number[];
      if (body?.isSelectAll) {
        const { branchIds: scopedBranchIds } = getOrganizationMetadata(req);
        branchIds =
          await this.branchService.resolveBranchBulkSelectionIds(
            body,
            scopedBranchIds,
          );
      } else {
        const requested = body?.branch_id?.length && Array.isArray(body.branch_id)
          ? body.branch_id
          : [body?.branch_id];
        branchIds = requested.map((id: any) => requireId(id, 'branch_id'));
        const { branchIds: scopedBranchIds } = getOrganizationMetadata(req);
        this.branchService.assertBranchesWithinScope(
          branchIds,
          scopedBranchIds,
        );
      }

      // ✅ 3️⃣ Pass both branchIds and organizationId
      const result = await this.branchService.deleteBranchById(
        branchIds,
        Number(organizationId),
        req,
      );

      return res.status(HttpStatus.OK).json(result);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      console.error('❌ Error deleting branch:', error);
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        success: false,
        message: safeErrorMessage(error, 'Failed to delete branch'),
      });
    }
  }

  @Post('activate-org-branch')
  @RequirePermission('Organization Setting', 'TOGGLE', 'Branch')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async activateOrgBranch(@Body() body: any, @Req() req, @Res() res) {
    const system_user_id = req.cookies.system_user_id;

    if (!system_user_id) {
      return {
        status: 401,
        message: 'Unauthorized: No branch ID found',
      };
    }

    const decrypted_system_user_id = decrypt(system_user_id.toString());
    try {
      const { branchIds: scopedBranchIds } = getOrganizationMetadata(req);
      const branch_ids =
        await this.branchService.resolveBranchBulkSelectionIds(
          body,
          scopedBranchIds,
        );

      if (!branch_ids || branch_ids.length === 0) {
        return res.status(HttpStatus.BAD_REQUEST).json({
          status: 'error',
          message: 'branch-ids must be a non-empty array',
        });
      }

      const result = await this.branchService.activateBranches(
        branch_ids,
        +decrypted_system_user_id,
      );
      return res.status(HttpStatus.OK).json(result);
    } catch (error) {
      console.error('Error activating branches:', error);
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        status: 'error',
        message: 'Failed to activate branches',
        error: safeErrorMessage(error),
      });
    }
  }

  @Post('deactivate-org-branch')
  @RequirePermission('Organization Setting', 'TOGGLE', 'Branch')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async deactivateOrgBranch(@Body() body: any, @Req() req, @Res() res) {
    const system_user_id = req.cookies.system_user_id;

    if (!system_user_id) {
      return res.status(HttpStatus.UNAUTHORIZED).json({
        status: 'error',
        message: 'Unauthorized: No system user ID found',
      });
    }

    const decrypted_system_user_id = decrypt(system_user_id.toString());

    try {
      const { branchIds: scopedBranchIds } = getOrganizationMetadata(req);
      const branch_ids =
        await this.branchService.resolveBranchBulkSelectionIds(
          body,
          scopedBranchIds,
        );

      if (!branch_ids || branch_ids.length === 0) {
        return res.status(HttpStatus.BAD_REQUEST).json({
          status: 'error',
          message: 'branch-ids must be a non-empty array',
        });
      }

      const result = await this.branchService.deactivateBranches(
        branch_ids,
        +decrypted_system_user_id,
      );

      return res.status(HttpStatus.OK).json(result);
    } catch (error) {
      console.error('Error deactivating branches:', error);
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        status: 'error',
        message: 'Failed to deactivate branches',
        error: safeErrorMessage(error),
      });
    }
  }

  @Post('create-primary-org-branch')
  @RequirePermission('Organization Setting', 'ADD', 'Branch')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async createPrimaryOrgBranch(@Body() body: any, @Req() req) {
  }

  // ============================================================
  // CONTROLLER
  // ============================================================
  @Post('import-excle-for-branches')
  @RequirePermission('Organization Setting', 'IMPORT', 'Branch')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async bulkImportBranches(
    @Body() dtos: any[],
    @Req() req: any,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const organizationID = req.cookies?.organization_id;

      const encryptedorganizationID = decrypt(organizationID);

      if (!encryptedorganizationID) {
        throw new Error('Orgnaization ID not found in cookies');
      }

      const orgId = Number(encryptedorganizationID);

      const system_user_id = req.cookies.system_user_id;

      if (!system_user_id) {
        return {
          statusCode: 401,
          message: 'Unauthorized: Missing user ID.',
          data: null,
        };
      }

      const decrypted_system_user_id = decrypt(system_user_id.toString());

      if (!decrypted_system_user_id) {
        return {
          statusCode: 401,
          message: 'Unauthorized: Invalid user ID.',
          data: null,
        };
      }

      const result = await this.branchService.bulkImportBranches(
        dtos,
        +orgId,
        +decrypted_system_user_id,
      );

      // Same HttpOnly/Secure/SameSite policy as every other auth cookie.
      // (JwtAuthGuard re-derives branch scope from the DB on each request.)
      res.cookie(
        'branch_access',
        JSON.stringify(result.data.branch_access),
        authCookieOptions(),
      );

      return result;
    } catch (error) {
      console.error('Bulk import error:', error);

      return {
        statusCode: 500,
        message: 'Internal Server Error during branch import',
        error: safeErrorMessage(error),
      };
    }
  }

  @Get('download-excle-for-branches-import')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @RequirePermission('Organization Setting', 'IMPORT', 'Branch')
  async downloadBranchImportTemplate(
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      // Generate the Excel template buffer
      const buffer =
        await this.branchService.downloadBranchImportTemplate();

      // Set headers for file download
      res.setHeader(
        'Content-Disposition',
        'attachment; filename=branch_template.xlsx',
      );
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );

      // Send the file
      res.send(buffer);
    } catch (error) {
      console.error('Error generating Branch template:', error);
      res.status(500).send('Failed to generate Excel template');
    }
  }

  @Post('export-orgnization-branches')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @RequirePermission('Organization Setting', 'VIEW', 'Branch')
  async exportOrganizationBranches(
    @Res() res: Response,
    @Body() dto: ListViewDto,
    @Req() req: any,
  ) {
    const branchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
      Number,
    );
    const buffer =
      await this.branchService.exportOrganizationBranchesExcel(
        dto,
        branchIds,
      );

    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename=organization-branches-${dateStamp}.xlsx`,
    });

    res.end(buffer);
  }

  @Get('getOrganizationBranches-for-dropdown')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getOrganizationBranchesForDropdown(@Req() req: any) {
    try {
      const branchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
        Number,
      );

      const dropdownBranches =
        await this.branchService.getAllBranchesforDropdown(branchIds);

      return {
        status: true,
        message: 'Branches fetched successfully',
        data: dropdownBranches,
      };
    } catch (error: any) {
      return {
        status: false,
        message: 'Failed to fetch branches',
        error: safeErrorMessage(error),
      };
    }
  }

  @Get('has-active-head-branch')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async checkActiveHeadBranchExists(@Req() req: Request) {
    const { schema } = getOrganizationMetadata(req);
    return await this.branchService.checkActiveHeadBranchExists(
      schema,
      req,
    );
  }

  @Post('create-new-branch')
  @RequirePermission('Organization Setting', 'ADD', 'Branch')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async createNewOrgBranch(
    @Body() payload: any,
    @Req() req: any,
    @Res() res: Response,
  ) {
    try {
      const organizationID = req.cookies.organization_id;
      const decrypted_organizationID = decrypt(organizationID);
      const system_user_id = req.cookies.system_user_id;
      const decrypted_system_user_id = decrypt(system_user_id.toString());
      const role_id_raw = req.cookies.role_id;

      // role_id is only used for super admin cookie update — not critical for branch creation
      const role_id = role_id_raw ? decrypt(role_id_raw.toString()) : null;

      if (!decrypted_organizationID) {
        throw new BadRequestException('Organization ID not found in cookies');
      }

      const organization_Id = Number(decrypted_organizationID);
      if (isNaN(organization_Id)) {
        throw new BadRequestException('Invalid decrypted organization ID');
      }


      const branch = await this.branchService.createBranch(
        payload,
        organization_Id,
        Number(decrypted_system_user_id),
        req,
      );

      // getUserByPublicID to get actual DB user_id for super admin check
      const actualUserId = await this.userService.getUserByPublicID(
        Number(decrypted_system_user_id),
      );

      const isSuperAdmin = Number(actualUserId) === 1 && Number(role_id) === 1;


      if (isSuperAdmin && branch.branch_id) {
        let currentAccess: number[] = [];
        try {
          const raw = req.cookies.branch_access;
          if (raw) {
            const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
            currentAccess = Array.isArray(parsed) ? parsed : [];
          }
        } catch {
          currentAccess = [];
        }

        if (!currentAccess.includes(branch.branch_id)) {
          currentAccess.push(branch.branch_id);
        }

        // res.cookie APPENDS a Set-Cookie header. The raw
        // res.setHeader('Set-Cookie', …) used here replaced every cookie
        // already on the response — e.g. the jwtToken / refresh token the
        // auth guard had just rotated. (The guard re-derives branch scope
        // from the DB on each request, so this cookie is informational.)
        res.cookie(
          'branch_access',
          JSON.stringify(currentAccess),
          authCookieOptions(),
        );
      }

      return res.status(HttpStatus.CREATED).json({
        statusCode: HttpStatus.CREATED,
        success: true,
        message: 'Branch created successfully',
        data: branch,
      });
    } catch (error: any) {
      console.error('Error creating branch:', error);

      if (error instanceof HttpException) {
        const status = error.getStatus();
        const response = error.getResponse();
        const message =
          typeof response === 'string'
            ? response
            : (response as any)?.message || safeErrorMessage(error);

        return res
          .status(status)
          .json({ statusCode: status, success: false, message });
      }

      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        success: false,
        message: 'An unexpected error occurred while creating the branch',
        error: safeErrorMessage(error),
      });
    }
  }

  @Post('get-all-orgnization-users')
  @RequirePermission('Organization Setting', 'VIEW', 'User')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getOrganizationUsers(@Body() dto: ListViewDto, @Req() req: any) {
    try {
      // ======================
      // BRANCH ACCESS
      // ======================
      const branchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
        Number,
      );

      const { schema, register_login_user_id } = getOrganizationMetadata(req);
      dto.schema = schema;
      dto.login_user_id = register_login_user_id;

      const result = await this.userService.fetchOrganizationUsers2(
        dto,
        branchIds,
      );

      return result;
    } catch (error) {
      console.error('Error in getOrganizationUsers:', error);
      return {
        success: false,
        message: 'An error occurred while fetching users',
        error: safeErrorMessage(error),
      };
    }
  }

  @Post('fetch-single-user-data')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async fetchSingleUsersData(
    @Body() body: { user_id: number },
    @Res() res: Response,
    @Req() req: any,
  ) {
    const { user_id } = body;
    if (!user_id) {
      return res
        .status(400)
        .json({ success: false, message: 'user_id is required' });
    }

    await this.userService.assertSelfOrUserViewPermission(req, +user_id);
    const { branchIds, register_login_user_id } = getOrganizationMetadata(req);
    await this.userService.assertUsersWithinBranchScope(
      [+user_id],
      branchIds,
      register_login_user_id ? Number(register_login_user_id) : null,
    );

    const response =
      await this.userService.fetchSingleUsersData(+user_id);
    return res.status(response.status).json(response);
  }

  @Post('fetch-single-user-profile')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async fetchSingleUsersProfile(
    @Body() body: { user_id: number },
    @Res() res: Response,
    @Req() req: any,
  ) {
    const { user_id } = body;
    if (!user_id) {
      return res
        .status(400)
        .json({ success: false, message: 'user_id is required' });
    }

    await this.userService.assertSelfOrUserViewPermission(req, +user_id);
    const { branchIds, register_login_user_id } = getOrganizationMetadata(req);
    await this.userService.assertUsersWithinBranchScope(
      [+user_id],
      branchIds,
      register_login_user_id ? Number(register_login_user_id) : null,
    );

    const response =
      await this.userProfileService.fetchSingleUsersProfile(+user_id);
    return res.status(response.status).json(response);
  }

  @Get('fetchAllUsers')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @RequirePermission('Organization Setting', 'VIEW', 'User')
  async fetchAllUsers(
    @Query('branch_id') branch_id: number,
    @Query('department_id') department_id?: number,
    @Req() req?: any,
  ) {
    try {
      const { branchIds, register_login_user_id } = getOrganizationMetadata(req);
      return await this.userService.fetchAllUsers2(
        branch_id,
        department_id,
        branchIds,
        register_login_user_id ? Number(register_login_user_id) : null,
      );
    } catch (error) {
      return false;
    }
  }

  @Post('upload-user-profile-image')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('profile_image', {
      storage: tempDiskStorage(),
      limits: { fileSize: USER_PROFILE_IMAGE_MAX_BYTES },
    }),
    TenantFileInterceptor({
      prefix: 'user',
      allowedExtensions: IMAGE_EXTENSIONS,
      maxBytes: USER_PROFILE_IMAGE_MAX_BYTES,
    }),
  )
  async uploadUserProfileImage(
    @UploadedFile() file: Express.Multer.File,
    @Res() res: Response,
  ) {
    const result = await this.userService.uploadUserProfileImage(file);
    return res.status(result.status).json(result);
  }

  @Post('insert-new-user')
  @RequirePermission('Organization Setting', 'ADD', 'User')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async createNewUser(@Body() payload: any, @Req() req: any) {
    validateUserPayload(payload, 'create');

    const organizationID = req.cookies?.organization_id;
    const encryptedorganizationID = organizationID
      ? decrypt(organizationID)
      : null;

    if (!encryptedorganizationID) {
      throw new BadRequestException('Organization ID not found in cookies');
    }

    const organization_Id = Number(encryptedorganizationID);
    if (isNaN(organization_Id)) {
      throw new BadRequestException('Invalid organization ID');
    }

    const system_user_id = req.cookies?.system_user_id;
    if (!system_user_id) {
      throw new UnauthorizedException('Unauthorized: No user ID found');
    }

    // The caller cannot create a user in a branch outside their own scope
    const { branchIds } = getOrganizationMetadata(req);
    const targetBranches = [
      ...(payload.branch_id ? [Number(payload.branch_id)] : []),
      ...(Array.isArray(payload.branch_access)
        ? payload.branch_access.map(Number)
        : []),
    ];
    if (
      branchIds?.length &&
      targetBranches.some((id) => !branchIds.map(Number).includes(id))
    ) {
      throw new ForbiddenException(
        'You do not have access to one or more of the selected branches',
      );
    }

    const decrypted_system_user_id = decrypt(system_user_id.toString());

    const newUser = await this.userService.createNewUser(
      payload,
      organization_Id,
      +decrypted_system_user_id,
      req?.authContext?.organizationId,
    );

    return newUser;
  }

  @Post('reinvite-user')
  @RequirePermission('Organization Setting', 'ADD', 'User')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  reinviteUser(@Body() payload: any, @Req() req: any) {

    const system_user_id = req.cookies.system_user_id;

    if (!system_user_id) {
      return {
        status: 401,
        message: 'Unauthorized: No user ID found',
      };
    }

    const decrypted_system_user_id = decrypt(system_user_id.toString());

    return this.userService.reinviteUser(
      +payload.userLoginId,
      +decrypted_system_user_id,
    );
  }

  @Post('update-user-management-data')
  @RequirePermission('Organization Setting', 'EDIT', 'User')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async updateUserManagementData(@Body() payload: any, @Req() req, @Res() res) {
    try {
      validateUserPayload(payload, 'update');
      const { branchIds, register_login_user_id } = getOrganizationMetadata(req);
      await this.userService.assertUsersWithinBranchScope(
        [Number(payload?.userId)],
        branchIds,
        register_login_user_id ? Number(register_login_user_id) : null,
      );
      // The user cannot be moved into a branch the caller does not hold
      const targetBranches = [
        ...(payload?.branch_id ? [Number(payload.branch_id)] : []),
        ...(Array.isArray(payload?.branch_access)
          ? payload.branch_access.map(Number)
          : []),
      ];
      this.branchService.assertBranchesWithinScope(targetBranches, branchIds);

      const updatedUser =
        await this.userService.updateUserManagementData(
          payload,
          req?.authContext?.organizationId,
          req?.authContext?.roleId,
        );

      return res.status(HttpStatus.OK).json({
        status: HttpStatus.OK,
        message: 'User updated successfully',
        data: updatedUser.data,
      });
    } catch (error) {
      return res.status(error.status || HttpStatus.INTERNAL_SERVER_ERROR).json({
        status: error.status || HttpStatus.INTERNAL_SERVER_ERROR,
        message: safeErrorMessage(error),
      });
    }
  }

  @Post('activate-users')
  @RequirePermission('Organization Setting', 'TOGGLE', 'User')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async activateUsers(
    @Body() body: any,
    @Res() res: Response,
    @Req() req: any,
  ) {
    const system_user_id = req.cookies.system_user_id;

    if (!system_user_id) {
      return {
        status: 401,
        message: 'Unauthorized: No user ID found',
      };
    }

    const decrypted_system_user_id = decrypt(system_user_id.toString());
    try {
      const { branchIds, register_login_user_id } =
        getOrganizationMetadata(req);
      const user_ids =
        await this.userService.resolveUserBulkSelectionIds(
          body,
          branchIds,
          register_login_user_id ? Number(register_login_user_id) : null,
        );

      if (!user_ids || user_ids.length === 0) {
        return res.status(HttpStatus.BAD_REQUEST).json({
          status: 'error',
          message: 'user_ids must be a non-empty array',
        });
      }

      const result = await this.userService.activateUsers(
        user_ids,
        +decrypted_system_user_id,
      );
      return res.status(HttpStatus.OK).json(result);
    } catch (error) {
      console.error('Error activating users:', error);
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        status: 'error',
        message: 'Failed to activate users',
        error: safeErrorMessage(error),
      });
    }
  }

  @Post('deactivate-users')
  @RequirePermission('Organization Setting', 'TOGGLE', 'User')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async deactivateUsers(
    @Body() body: any,
    @Res() res: Response,
    @Req() req: any,
  ) {
    const system_user_id = req.cookies.system_user_id;

    if (!system_user_id) {
      return {
        status: 401,
        message: 'Unauthorized: No user ID found',
      };
    }

    const decrypted_system_user_id = decrypt(system_user_id.toString());
    try {
      const { branchIds, register_login_user_id } =
        getOrganizationMetadata(req);
      const user_ids =
        await this.userService.resolveUserBulkSelectionIds(
          body,
          branchIds,
          register_login_user_id ? Number(register_login_user_id) : null,
        );

      if (!user_ids || user_ids.length === 0) {
        return res.status(HttpStatus.BAD_REQUEST).json({
          status: 'error',
          message: 'user_ids must be a non-empty array',
        });
      }

      const result = await this.userService.deactivateUsers(
        user_ids,
        +decrypted_system_user_id,
      );
      return res.status(HttpStatus.OK).json(result);
    } catch (error) {
      console.error('Error deactivating users:', error);
      return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        status: 'error',
        message: 'Failed to deativate users',
        error: safeErrorMessage(error),
      });
    }
  }

  @Post('delete-user-management-data')
  @RequirePermission('Organization Setting', 'DELETE', 'User')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async deleteUserManagementData(@Body() body: any, @Req() req, @Res() res) {
    const organizationID = req.cookies?.organization_id;

    const encryptedorganizationID = organizationID
      ? decrypt(organizationID)
      : null;

    if (!encryptedorganizationID) {
      throw new BadRequestException('Organization ID not found in cookies');
    }

    const organization_Id = Number(encryptedorganizationID);

    let userIds: number[];
    if (body?.isSelectAll) {
      const { branchIds, register_login_user_id } =
        getOrganizationMetadata(req);
      userIds = await this.userService.resolveUserBulkSelectionIds(
        body,
        branchIds,
        register_login_user_id ? Number(register_login_user_id) : null,
      );
    } else {
      userIds = validateUserIds(body);
      const { branchIds, register_login_user_id } = getOrganizationMetadata(req);
      await this.userService.assertUsersWithinBranchScope(
        userIds.map(Number),
        branchIds,
        register_login_user_id ? Number(register_login_user_id) : null,
      );
    }
    const result = await this.userService.deleteUserManagementData(
      userIds,
      +organization_Id,
    );
    return res.status(HttpStatus.OK).json(result);
  }

  @Post('export-users-excel')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @RequirePermission('Organization Setting', 'VIEW', 'User')
  async exportUsersToExcel(
    @Res() res: Response,
    @Body() dto: ListViewDto,
    @Req() req: any,
  ) {
    const { branchIds, register_login_user_id } = getOrganizationMetadata(req);
    const buffer =
      await this.userImportExportService.exportFilteredExcelForUsers(
        dto,
        branchIds,
        register_login_user_id ? Number(register_login_user_id) : null,
      );
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename=users-${dateStamp}.xlsx`,
    });
    res.end(buffer);
  }

  @Post('reset-password-by-admin')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async resetPasswordByAdmin(@Query('userId') userId: number, @Req() req: any) {
    await this.userService.assertCallerPermission(
      req,
      'reset_password',
      "You do not have permission to reset other users' passwords.",
    );
    const { branchIds, register_login_user_id } = getOrganizationMetadata(req);
    await this.userService.assertUsersWithinBranchScope(
      [Number(userId)],
      branchIds,
      register_login_user_id ? Number(register_login_user_id) : null,
    );
    const system_user_id = req.cookies.system_user_id;
    const decrypted_system_user_id = decrypt(system_user_id.toString());
    if (!decrypted_system_user_id) {
      throw new UnauthorizedException('Invalid session');
    }

    return await this.userPasswordService.sendResetPasswordEmailByAdmin(
      Number(userId),
      Number(decrypted_system_user_id),
    );
  }

  @Post('change-user-password-by-admin')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @RequirePermission('Organization Setting', 'EDIT', 'User')
  async changeUserPasswordByAdmin(
    @Body()
    dto: {
      userId: number;
      newPassword: string;
      sendEmailNotification?: boolean;
    },
    @Req() req: any,
  ) {
    await this.userService.assertCallerPermission(
      req,
      'change_password',
      "You do not have permission to change other users' passwords.",
    );
    this.userPasswordService.assertAdminPasswordInput(
      dto?.userId,
      dto?.newPassword,
    );
    const { branchIds, register_login_user_id } = getOrganizationMetadata(req);
    await this.userService.assertUsersWithinBranchScope(
      [Number(dto.userId)],
      branchIds,
      register_login_user_id ? Number(register_login_user_id) : null,
    );
    const system_user_id = req.cookies.system_user_id;
    const decrypted_system_user_id = decrypt(system_user_id.toString());
    if (!decrypted_system_user_id) {
      throw new UnauthorizedException('Invalid session');
    }

    return await this.userPasswordService.changeUserPasswordByAdmin(
      Number(dto.userId),
      dto.newPassword,
      Boolean(dto.sendEmailNotification),
      Number(decrypted_system_user_id),
      requireAuthContext(req).roleId,
    );
  }

  @Get('download-user-excle-import-template')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @RequirePermission('Organization Setting', 'IMPORT', 'User')
  async generateUserTemplate(
    @Query('type') type: string = 'invite',
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      // Generate the Excel template buffer
      const branchIds = JSON.parse(req.cookies?.branch_access || '[]').map(
        Number,
      );
      const isCreateMode = type === 'create';
      const buffer = await this.userImportExportService.generateUserTemplate(
        branchIds,
        type,
      );

      const fileName = isCreateMode
        ? 'user_create_template.xlsx'
        : 'user_invite_template.xlsx';

      // Set headers for file download
      res.setHeader('Content-Disposition', `attachment; filename=${fileName}`);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );

      // Send the file
      res.send(buffer);
    } catch (error) {
      console.error('Error generating user template:', error);
      res.status(500).send('Failed to generate Excel template');
    }
  }

  @Post('bulk-excle-import-user')
  @RequirePermission('Organization Setting', 'IMPORT', 'User')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async bulkCreateUser(@Body() dtos: any[], @Req() req: any) {
    // 🟢 Point 1: Extract from cookies
    const system_user_id = req.cookies.system_user_id;
    const organizationID = req.cookies.organization_id;

    // 🔐 Point 2: Decrypt IDs
    const decrypted_system_user_id = decrypt(system_user_id?.toString());
    const encryptedorganizationID = decrypt(organizationID);

    // 🔍 Point 3: Validate organization ID
    if (!encryptedorganizationID) {
      console.error('❌ [Point 3] Organization ID not found in cookies');
      throw new Error('Organization ID not found in cookies');
    }

    const organization_Id = Number(encryptedorganizationID);
    if (isNaN(organization_Id)) {
      throw new Error('Invalid decrypted organization ID');
    }

    // 📦 Point 4: Log first DTO sample for debugging

    // ✅ Point 5: Proceed to service if valid user
    if (decrypted_system_user_id) {
      return await this.userImportExportService.bulkCreateUsers(
        dtos,
        organization_Id,
        +decrypted_system_user_id,
      );
    } else {
      console.error('❌ [Point 7] Invalid or missing decrypted user ID');
      return {
        statusCode: 401,
        message: 'Unauthorized: Invalid or missing user ID.',
        data: null,
      };
    }
  }

  // Server-to-server from Billing: no user session; protected by the internal API key.
  @Public()
  @UseGuards(InternalApiKeyGuard)
  @Post('create-notification')
  async createNotification(@Body() dto: CreateNotificationDto) {

    const tenantId = dto.organization_id;


    const result = await this.notificationService.createNotification(
      dto,
      tenantId,
    );

    return result;
  }

  // @Get('tenant-user-id')
  // async getTenantUserId(@Req() req: Request) {
  //   const mainUserEncrypted = req.cookies?.main_user_id;
  //   const orgId = req.cookies?.organization_id;
  //   const tenantId = Number(decrypt(orgId));
  //   console.log('🔑 Tenant ID from cookie:', tenantId);

  //   if (!mainUserEncrypted) {
  //     throw new HttpException(
  //       'Required cookie main_user_id is missing',
  //       HttpStatus.BAD_REQUEST,
  //     );
  //   }

  //   // ✅ Decrypt the user ID directly from the cookie
  //   const tenantUserId = Number(decrypt(mainUserEncrypted));
  //   console.log('🔑 Tenant User ID from cookie:', tenantUserId);

  //   if (isNaN(tenantUserId)) {
  //     throw new HttpException(
  //       'Invalid main_user_id value in cookie',
  //       HttpStatus.BAD_REQUEST,
  //     );
  //   }

  //   return { tenantUserId };
  // }
  @Get('tenant-user-id')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getTenantUserId(@Req() req: Request) {
    const mainUserEncrypted = req.cookies?.main_user_id;
    const orgId = req.cookies?.organization_id;

    if (!orgId) {
      throw new HttpException(
        'Required cookie organization_id is missing',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!mainUserEncrypted) {
      throw new HttpException(
        'Required cookie main_user_id is missing',
        HttpStatus.BAD_REQUEST,
      );
    }

    const tenantId = Number(decrypt(orgId));


    if (isNaN(tenantId)) {
      throw new HttpException(
        'Invalid organization_id value in cookie',
        HttpStatus.BAD_REQUEST,
      );
    }

    const tenantUserId = Number(decrypt(mainUserEncrypted));


    if (isNaN(tenantUserId)) {
      throw new HttpException(
        'Invalid main_user_id value in cookie',
        HttpStatus.BAD_REQUEST,
      );
    }

    // organizationId scopes the bell-notification socket room — tenant user
    // ids repeat across organisations, so userId alone is not unique.
    return { tenantUserId, organizationId: tenantId };
  }

  /**
   * NA-2830: whose bell this is comes from the signed-in session cookie, never
   * from the client. recipient_id in the query was trusted before, so any
   * user could read another user's notifications by changing it.
   */
  private notificationRecipient(req: Request, queryRecipient?: string): string {
    const mainUserEncrypted = (req as any).cookies?.main_user_id;
    if (mainUserEncrypted) {
      const id = Number(decrypt(mainUserEncrypted));
      if (Number.isFinite(id) && id > 0) return String(id);
    }
    if (queryRecipient) return String(queryRecipient);
    throw new HttpException(
      'main_user_id cookie missing',
      HttpStatus.BAD_REQUEST,
    );
  }

  @Get('in-app')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getNotifications(
    @Query('recipient_id') queryRecipientId: string,
    @Req() req: Request,
  ) {
    const recipientId = this.notificationRecipient(req, queryRecipientId);
    const orgEncrypted = req.cookies?.organization_id;

    if (!orgEncrypted) {
      throw new HttpException(
        'organization_id cookie missing',
        HttpStatus.BAD_REQUEST,
      );
    }

    const organizationId = Number(decrypt(orgEncrypted));


    return this.notificationService.getNotifications(
      recipientId,
      organizationId,
    );
  }

  @Get('in-app/unread-count')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async getUnreadCount(
    @Query('recipient_id') queryRecipientId: string,
    @Req() req: Request,
  ) {
    const recipientId = this.notificationRecipient(req, queryRecipientId);
    const orgEncrypted = req.cookies?.organization_id;

    if (!orgEncrypted) {
      throw new HttpException(
        'organization_id cookie missing',
        HttpStatus.BAD_REQUEST,
      );
    }

    const organizationId = Number(decrypt(orgEncrypted));


    return this.notificationService.getUnreadCount(recipientId, organizationId);
  }

  @Post('mark-read')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async markAsRead(
    @Req() req: Request,
    @Body() body: { ids?: number | number[] },
  ) {
    const orgEncrypted = req.cookies?.organization_id;

    if (!orgEncrypted) {
      throw new HttpException(
        'organization_id missing',
        HttpStatus.BAD_REQUEST,
      );
    }

    const organizationId = Number(decrypt(orgEncrypted));

    // NA-3903: an empty or bad `ids` is a 400, not "mark everything".
    const ids = parseMarkReadIds(body?.ids);

    // Only the signed-in user's own notifications (was: every user's in the org).
    const result = await this.notificationService.markAsRead(
      organizationId,
      ids,
      this.notificationRecipient(req),
    );

    return {
      success: true,
      updatedCount: result,
    };
  }

  @Post('update-user-profile-image')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('profile_image', {
      storage: tempDiskStorage(),
      limits: { fileSize: USER_PROFILE_IMAGE_MAX_BYTES },
    }),
    TenantFileInterceptor({
      prefix: 'user',
      allowedExtensions: IMAGE_EXTENSIONS,
      maxBytes: USER_PROFILE_IMAGE_MAX_BYTES,
    }),
  )
  async ipdateUserProfileImage(
    @UploadedFile() file: Express.Multer.File,
    @Body('user_id') user_id: string,
    @Res() res: Response,
    @Req() req: Request,
  ) {
    try {
      await this.userService.assertSelfOrUserViewPermission(
        req,
        Number(user_id),
        'You do not have permission to change the photo of other users.',
        'edit',
      );
    } catch (error) {
      await deleteStoredFile((file as any)?.storedPath, {
        orgId: requireAuthContext(req).organizationId,
      });
      throw error;
    }
    const result = await this.userProfileService.saveAndUpdateUserProfileImage(
      Number(user_id),
      file,
    );
    return res.status(result.status).json(result);
  }

  @Post('clear-all')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async clear(@Req() req: Request, @Body() body: { id?: number }) {
    const orgEncrypted = req.cookies?.organization_id;

    if (!orgEncrypted) {
      throw new HttpException(
        'organization_id missing',
        HttpStatus.BAD_REQUEST,
      );
    }

    const organizationId = Number(decrypt(orgEncrypted));

    // Only the signed-in user's own notifications (was: every user's in the org).
    return this.notificationService.clearNotifications(
      organizationId,
      body.id,
      this.notificationRecipient(req),
    );
  }
}
