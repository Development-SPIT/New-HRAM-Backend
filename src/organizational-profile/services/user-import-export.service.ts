import { userLimitFeatureId } from 'src/common/config/billing-product';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isEmail } from 'class-validator';
import { DataSource, Repository } from 'typeorm';
import * as XlsxPopulate from 'xlsx-populate';
import { RequestContextService } from 'src/common/context/request-context.service';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
import { formatExcelTable } from 'src/common/excel/excel-export-formatting';
import { ListViewDtoForExcleExport } from 'src/common/listviewDTO/list-view-export-excle.dto copy';
import {
  NotificationHelper,
  NotificationRecipient,
} from 'src/common/notifications/notifications.helper';
import { statusSortOrder } from 'src/common/pagination/keyset-pagination';
import { DropdownCacheService } from 'src/common/redis/dropdown-cache.service';
import { DROPDOWN } from 'src/common/redis/dropdown-entities';
import { RedisService } from 'src/common/redis/redis.service';
import { RestrictionUtil } from 'src/common/restriction/restriction-util';
import { buildPasswordLink } from 'src/common/session/password-reset-token';
import { UsageUtil } from 'src/common/usage/usage-util';
import { escapeLike } from 'src/common/utils/like';
import { RegisterOrganization } from 'src/organization_register/entities/register-organization.entity';
import {
  InviteStatus,
  RegisterUserLogin,
} from 'src/organization_register/entities/register-user-login.entity';
import { RolesPermission } from 'src/roles_permissions/entities/roles_permission.entity';
import { RolesPermissionsService } from 'src/roles_permissions/roles_permissions.service';
import { SUPER_ADMIN_ROLE_ID } from 'src/common/session/special-permission';
import { Branch } from '../entity/branches.entity';
import { User } from '../entity/organizational-user.entity';
import { normalizeImportPhone } from '../import-phone';
import { hashPassword, scopeIntegers } from '../profile-helpers';
import { BranchService } from './branch.service';
import { DepartmentService } from './department.service';
import { OrganizationUserService } from './organization-user.service';

/** Users: Excel template, bulk import and export. */
@Injectable()
export class UserImportExportService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly redisService: RedisService,
    private readonly notificationHelper: NotificationHelper,
    private readonly rolesService: RolesPermissionsService,
    private readonly dropdownCache: DropdownCacheService,
    private readonly requestContext: RequestContextService,
    private readonly branchService: BranchService,
    private readonly departmentService: DepartmentService,
    private readonly userService: OrganizationUserService,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(RegisterUserLogin)
    private readonly registerUser: Repository<RegisterUserLogin>,

    @InjectRepository(RegisterOrganization)
    private readonly registerOrganization: Repository<RegisterOrganization>,

    @InjectRepository(RolesPermission)
    private readonly rolesPermissionRepository: Repository<RolesPermission>,
  ) {}

  async fetchOrganizationRoles(): Promise<any> {
    const roles = await this.rolesPermissionRepository.find({
      where: {
        is_active: true,
        is_deleted: false,
      },
      select: ['role_id', 'role_name'],
      order: { role_name: 'ASC' },
    });

    return {
      status: 'success',
      message: 'Roles retrieved successfully.',
      data: roles,
    };
  }

  async generateUserTemplate(branchIds: number[], type: string = 'invite') {
    try {
      // ======================
      // FETCH DROPDOWN DATA
      // ======================

      const branches: any[] = await this.branchService.getAllBranchesforDropdown(branchIds);

      const departmentResponse: any =
        await this.departmentService.getAllDepartmentAndItsDegination();

      const departments: any[] = departmentResponse.data || [];

      // console.log('USER TEMPLATES');
      // console.log('branches:1', branches);
      // console.log('departments:1', departments);

      const rolesResponse: any =
        await this.rolesService.getAllOrganizationRoles();

      const roles: any[] = (rolesResponse.data || []).filter(
        (r: any) => r.value !== SUPER_ADMIN_ROLE_ID,
      );


      // ======================
      // CREATE WORKBOOK & SHEETS
      // ======================

      const workbook = await XlsxPopulate.fromBlankAsync();

      const mainSheet = workbook.sheet(0);
      mainSheet.name('User_Template');

      const dataSheet = workbook.addSheet('Data');

      // ======================
      // EXCEL HELPER FUNCTIONS
      // ======================

      function toExcelSafeName(name: string): string {
        return name
          .replace(/[^A-Za-z0-9]/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_+|_+$/g, '');
      }

      function colToLetter(col: number): string {
        let letter = '';

        while (col > 0) {
          const r = (col - 1) % 26;

          letter = String.fromCharCode(65 + r) + letter;

          col = Math.floor((col - 1) / 26);
        }

        return letter;
      }

      // ======================
      // TEMPLATE INSTRUCTIONS
      // ======================

      const isCreateMode = type === 'create';

      const instructions = isCreateMode
        ? [
            'Instructions:',
            '1. Fill in the fields starting from row 8.',
            '2. Use dropdown values where available. Column Colour Mean Red = Required ,Orange = Required + Dropdown , SkyBlue = Dropdown Only',
            '3. Designation depends on selected Department.',
            '4. Password must be at least 8 characters long and contain uppercase, lowercase, and a number (e.g. Admin@123).',
            '5. Do not edit the header row (Row 7).',
          ]
        : [
            'Instructions:',
            '1. Fill in the fields starting from row 8.',
            '2. Use dropdown values where available. Column Colour Mean Red = Required ,Orange = Required + Dropdown , SkyBlue = Dropdown Only',
            '3. Designation depends on selected Department.',
            '4. Do not edit the header row (Row 7).',
          ];

      instructions.forEach((text, idx) => {
        mainSheet
          .cell(idx + 1, 1)
          .value(text)
          .style({
            bold: true,
            fontColor: '0000FF',
          });
      });

      // ======================
      // TEMPLATE CONFIGURATION
      // ======================

      const HEADER_ROW = 7;
      const DATA_ROW = 8;
      const MAX_ROWS = 3000;

      // ======================
      // HEADER DEFINITIONS
      // ======================

      const headers = [
        { label: 'First Name', required: true },
        { label: 'Middle Name', required: false },
        { label: 'Last Name', required: false },
        { label: 'Email Address', required: true },
        { label: 'Phone Number', required: false },
        { label: 'Employee ID', required: false },
        { label: 'Branch', required: true },
        { label: 'Department', required: false },
        { label: 'Designation', required: false },
        { label: 'Role', required: true },
        { label: 'Is User Department Head (yes/no)', required: false },
      ];

      if (isCreateMode) {
        headers.push(
          { label: 'Password', required: true },
          {
            label: 'Force Password Change on First Login (yes/no)',
            required: false,
          },
        );
      }

      // ======================
      // SET COLUMN WIDTHS
      // ======================

      const widths = isCreateMode
        ? [20, 20, 20, 30, 20, 20, 20, 25, 25, 20, 30, 25, 38]
        : [20, 20, 20, 30, 20, 20, 20, 25, 25, 20, 30];

      widths.forEach((w, i) => mainSheet.column(i + 1).width(w));

      // // ======================
      // // CREATE HEADER ROW
      // // ======================

      // headers.forEach((h, i) => {
      //   const cell = mainSheet.cell(HEADER_ROW, i + 1);

      //   cell.value(h.label).style({
      //     bold: true,
      //   });

      //   if (h.required) {
      //     cell.style({
      //       fill: 'FFCCCC',
      //     });
      //   }
      // });

      // ======================
      // CREATE HEADER ROW
      // ======================

      headers.forEach((h, i) => {
        const cell = mainSheet.cell(HEADER_ROW, i + 1);

        cell.value(h.label).style({
          bold: true,
          horizontalAlignment: 'center',
        });

        // ======================
        // DROPDOWN COLUMNS
        // ======================

        const dropdownColumns = [
          'Branch',
          'Department',
          'Designation',
          'Role',
          'Is User Department Head (yes/no)',
          'Force Password Change on First Login (yes/no)',
        ];

        const isDropdown = dropdownColumns.includes(h.label);

        // ======================
        // APPLY SAME COLOUR LOGIC
        // AS THE OTHER TEMPLATES
        // ======================

        if (h.required && isDropdown) {
          // Required + Dropdown
          cell.style({
            fill: 'FFD580',
          });
        } else if (h.required) {
          // Required only
          cell.style({
            fill: 'FFCCCC',
          });
        } else if (isDropdown) {
          // Dropdown only
          cell.style({
            fill: 'CCECFF',
          });
        }
      });

      // ======================
      // PREPARE DEPARTMENT & DESIGNATION MAP
      // ======================

      const departmentNames = departments.map((d) => d.label.trim());

      const designationMap: Record<string, string[]> = {};

      departments.forEach((d) => {
        designationMap[d.label.trim()] =
          d.children?.map((c: any) => c.designationName.trim()) || [];
      });

      // Column letters by header label (no hard-coded letters below)
      const colMap: Record<string, string> = {};

      headers.forEach((h, idx) => {
        colMap[h.label] = colToLetter(idx + 1);
      });

      // ======================
      // POPULATE DATA SHEET
      // ======================

      // Branches → Column A
      branches.forEach((b, i) => dataSheet.cell(i + 1, 1).value(b.label));

      // Departments → Column B
      departmentNames.forEach((d, i) => dataSheet.cell(i + 1, 2).value(d));

      // Roles → Column C
      roles.forEach((r, i) => dataSheet.cell(i + 1, 3).value(r.label));

      // ======================
      // CREATE DESIGNATION NAMED RANGES
      // ======================

      let col = 4;

      for (const dept of Object.keys(designationMap)) {
        const list = designationMap[dept];

        if (!list.length) continue;

        const safe = toExcelSafeName(dept);

        const colLetter = colToLetter(col);

        dataSheet.cell(1, col).value(safe);

        list.forEach((des, i) => dataSheet.cell(i + 2, col).value(des));

        workbook.definedName(
          safe,
          `Data!$${colLetter}$2:$${colLetter}$${list.length + 1}`,
        );

        col++;
      }

      // ======================
      // BRANCH DROPDOWN
      // ======================

      if (branches.length > 0) {
        mainSheet
          .range(
            `${colMap['Branch']}${DATA_ROW}:${colMap['Branch']}${MAX_ROWS}`,
          )
          .dataValidation({
            type: 'list',
            formula1: `Data!$A$1:$A$${branches.length}`,
            allowBlank: true,
            showErrorMessage: true,
            errorTitle: 'Invalid Selection',
            error: 'Please select only from dropdown values',
          });
      }

      // ======================
      // DEPARTMENT DROPDOWN
      // ======================

      if (departmentNames.length > 0) {
        mainSheet
          .range(
            `${colMap['Department']}${DATA_ROW}:${colMap['Department']}${MAX_ROWS}`,
          )
          .dataValidation({
            type: 'list',
            formula1: `Data!$B$1:$B$${departmentNames.length}`,
            allowBlank: true,
            showErrorMessage: true,
            errorTitle: 'Invalid Selection',
            error: 'Please select only from dropdown values',
          });
      }

      // ======================
      // ROLE DROPDOWN
      // ======================

      if (roles.length > 0) {
        mainSheet
          .range(`${colMap['Role']}${DATA_ROW}:${colMap['Role']}${MAX_ROWS}`)
          .dataValidation({
            type: 'list',
            formula1: `Data!$C$1:$C$${roles.length}`,
            allowBlank: false,
            showErrorMessage: true,
            errorTitle: 'Invalid Selection',
            error: 'Please select only from dropdown values',
          });
      }

      // ======================
      // DEPENDENT DESIGNATION DROPDOWN
      // ======================

      if (Object.keys(designationMap).length > 0) {
        const desCol = colMap['Designation'];
        const depCol = colMap['Department'];
        for (let r = DATA_ROW; r <= MAX_ROWS; r++) {
          mainSheet.cell(`${desCol}${r}`).dataValidation({
            type: 'list',
            allowBlank: true,
            showErrorMessage: true,
            errorTitle: 'Invalid Selection',
            error: 'Please select only from dropdown values',
            formula1: `=IF($${depCol}${r}="","",
            INDIRECT(
              SUBSTITUTE(
                SUBSTITUTE(
                  SUBSTITUTE(
                    SUBSTITUTE(
                      SUBSTITUTE(
                        SUBSTITUTE($${depCol}${r}," ","_"),"/","_"
                      ),"(","_"
                    ),")",""
                  ),"__","_"
                ),"__","_"
              )
            )
          )`,
          });
        }
      }

      // ======================
      // YES / NO DROPDOWN
      // ======================

      mainSheet
        .range(
          `${colMap['Is User Department Head (yes/no)']}${DATA_ROW}:${colMap['Is User Department Head (yes/no)']}${MAX_ROWS}`,
        )
        .dataValidation({
          type: 'list',
          formula1: `"yes,no"`,
          allowBlank: true,
          showErrorMessage: true,
          errorTitle: 'Invalid Selection',
          error: 'Please select only from dropdown values',
        });

      if (
        isCreateMode &&
        colMap['Force Password Change on First Login (yes/no)']
      ) {
        mainSheet
          .range(
            `${colMap['Force Password Change on First Login (yes/no)']}${DATA_ROW}:${colMap['Force Password Change on First Login (yes/no)']}${MAX_ROWS}`,
          )
          .dataValidation({
            type: 'list',
            formula1: `"yes,no"`,
            allowBlank: true,
            showErrorMessage: true,
            errorTitle: 'Invalid Selection',
            error: 'Please select only from dropdown values',
          });
      }

      // ======================
      // APPLY ROW VALIDATIONS
      // ======================

      for (let r = DATA_ROW; r <= MAX_ROWS; r++) {
        // ======================
        // FIRST NAME VALIDATION
        // ======================

        mainSheet.cell(`${colMap['First Name']}${r}`).dataValidation({
          type: 'custom',
          formula1: `=LEN(${colMap['First Name']}${r})>0`,
          showErrorMessage: true,
          errorTitle: 'Required',
          error: 'First Name is required',
        });

        // ======================
        // EMAIL VALIDATION
        // ======================

        mainSheet.cell(`${colMap['Email Address']}${r}`).dataValidation({
          type: 'custom',
          formula1: `=OR(${colMap['Email Address']}${r}="",ISNUMBER(FIND("@",${colMap['Email Address']}${r})))`,
          showErrorMessage: true,
          errorTitle: 'Invalid Email',
          error: 'Enter a valid email address',
        });

        // ======================
        // PHONE NUMBER NUMERIC VALIDATION
        // ======================

        mainSheet.cell(`${colMap['Phone Number']}${r}`).dataValidation({
          type: 'whole',
          operator: 'greaterThanOrEqual',
          formula1: '0',
          allowBlank: false,
          showErrorMessage: true,
          errorTitle: 'Invalid Phone Number',
          error: 'Phone number must be numeric',
        });

        // ======================
        // PHONE NUMBER LENGTH VALIDATION
        // ======================

        mainSheet.cell(`${colMap['Phone Number']}${r}`).dataValidation({
          type: 'textLength',
          operator: 'equal',
          formula1: '10',
          showErrorMessage: true,
          errorTitle: 'Invalid Phone Length',
          error: 'Phone number must be 10 digits',
        });

        if (isCreateMode && colMap['Password']) {
          mainSheet.cell(`${colMap['Password']}${r}`).dataValidation({
            type: 'custom',
            formula1: `=LEN(${colMap['Password']}${r})>=8`,
            showErrorMessage: true,
            errorTitle: 'Password Required',
            error: 'Password must be at least 8 characters long',
          });
        }
      }

      // ======================
      // HIDE DATA SHEET
      // ======================

      dataSheet.hidden(true);

      // ======================
      // RETURN EXCEL BUFFER
      // ======================

      return await workbook.outputAsync();
    } catch (error) {
      // ======================
      // ERROR HANDLING
      // ======================

      console.error('❌ Error generating user template:', error);

      throw new Error('Failed to generate Excel user template');
    }
  }

  async bulkCreateUsers(
    dtos: any[],
    organizationId: number,
    createdBy: number,
  ) {

    // ==========================
    // Resolve Creator User ID
    // ==========================
    const userId = await this.userService.getUserIdByRegisterLoginId(createdBy);

    const successUsers = [];
    const errorUsers = [];

    // ==========================
    // Organization ID Validation
    // ==========================
    if (!organizationId || isNaN(organizationId)) {
      throw new Error('Invalid organization ID');
    }


    // ==========================
    // Fetch Reference Data
    // ==========================

    const branchResponse = await this.branchService.getAllOrganizationBranches();
    const branches = branchResponse.data;

    const departmentResponse = await this.departmentService.getAllDepartmentAndItsDegination();
    const departments = departmentResponse.data;

    const rolesResponse = await this.fetchOrganizationRoles();
    // Super Admin is never assignable, also not through a file.
    const roles = rolesResponse.data.filter(
      (role: RolesPermission) => role.role_id !== SUPER_ADMIN_ROLE_ID,
    );

    // Names: letters (any language), spaces and . ' - only — no digits
    const NAME_PATTERN = /^[\p{L}][\p{L}\p{M}\s.'-]*$/u;

    // ==========================
    // Fetch Primary User & Billing Info
    // ==========================

    const primaryUserLogin = await this.registerUser.findOne({
      where: {
        organization_id: organizationId,
        is_primary_user: 'Y',
        is_deleted: 0,
      },
    });

    if (!primaryUserLogin) {
      throw new Error('Primary user not found');
    }

    const orgBillingId = primaryUserLogin.org_billing_id;

    // ==========================
    // Fetch creator user
    // ==========================

    const creatorUser = await this.userRepository
      .createQueryBuilder('user')
      .where('user.user_id = :userId', { userId })
      .getOne();

    // ==========================
    // Fetch org data
    // ==========================

    const OrgData = await this.registerOrganization
      .createQueryBuilder('org')
      .where('org.organization_id = :organizationId', { organizationId })
      .getOne();

    // ==========================
    // Preload Existing Emails
    // ==========================

    const existingUsers = await this.registerUser.find({
      select: ['business_email'],
    });

    const existingEmailSet = new Set(
      existingUsers
        .filter((user) => user.business_email)
        .map((user) => user.business_email.toLowerCase()),
    );

    // ==========================
    // Feature Restriction
    // ==========================

    const featureIdForUserCreation = userLimitFeatureId();

    const enableFeatureRestriction =
      process.env.ENABLE_FEATURE_RESTRICTION === 'true';

    let maxUsers: number | null = null;
    let remainingSlots: number = Infinity;
    let totalUsersBefore = 0;

    if (enableFeatureRestriction) {
      const { assetRestriction, billingRestriction } =
        await RestrictionUtil.checkRestrictionAndLimitation(
          organizationId,
          featureIdForUserCreation,
        );

      if (billingRestriction?.value) {
        maxUsers = Number(billingRestriction.value);
      } else if (assetRestriction?.overrideValue) {
        maxUsers = Number(assetRestriction.overrideValue);
      }

      if (maxUsers !== null) {
        totalUsersBefore = await this.userRepository.count({
          where: {
            organization_id: organizationId,
            is_deleted: 0,
          },
        });

        remainingSlots = maxUsers - totalUsersBefore;

        if (remainingSlots <= 0) {
          throw new HttpException(
            `User creation failed: subscription limit reached. Your plan allows a maximum of ${maxUsers} users. You already have ${totalUsersBefore} users. Please upgrade your subscription to add more users.`,
            HttpStatus.FORBIDDEN,
          );
        }
      }
    }

    // ==========================
    // Bulk Processing Arrays
    // ==========================

    const registerUserPayloads: any[] = [];
    const validUserMeta: any[] = [];
    const notificationQueue: any[] = [];

    let createdCount = 0;

    // ==========================
    // Validation Loop
    // ==========================
    for (const [rowIndex, dto] of dtos.entries()) {
      const rowNo = rowIndex + 1; // data row in the file (1 = first user)
      try {
        // ==========================
        // Subscription Check
        // ==========================

        if (
          enableFeatureRestriction &&
          maxUsers !== null &&
          createdCount >= remainingSlots
        ) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: `Subscription limit exceeded. Your plan allows a maximum of ${maxUsers} users. Cannot add more users.`,
          });

          continue;
        }

        // ==========================
        // First Name Validation
        // ==========================

        if (!dto.first_name?.toString().trim()) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: 'First Name is required',
          });

          continue;
        }

        // Names may contain letters only (no numbers / symbols)
        const badNameField = (
          [
            ['First Name', dto.first_name],
            ['Middle Name', dto.middle_name],
            ['Last Name', dto.last_name],
          ] as [string, any][]
        ).find(([, v]) => {
          const t = v === null || v === undefined ? '' : String(v).trim();
          return t !== '' && !NAME_PATTERN.test(t);
        });

        if (badNameField) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: `${badNameField[0]} can contain letters only (no numbers or special characters)`,
          });

          continue;
        }

        // ==========================
        // Resolve Email
        // ==========================

        const email =
          String(
            dto.users_business_email || dto.email || dto.email_address || '',
          ).trim() || null;

        // ==========================
        // Email Validation
        // ==========================

        if (!email) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: 'Email is required',
          });

          continue;
        }

        // NA-2974: same rule as Add User (@IsEmail on CreateUserDto)
        if (!isEmail(email)) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: `Email '${email}' is not a valid email address`,
          });

          continue;
        }

        // ==========================
        // Duplicate Email Check
        // ==========================

        if (existingEmailSet.has(email.toLowerCase())) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: `Email '${email}' already exists`,
          });

          continue;
        }

        // NA-3843: same phone rule as manual entry
        const phoneCheck = normalizeImportPhone(dto.phone_number || dto.phone);
        if (!phoneCheck.valid) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason:
              'Phone Number must be 10 digits starting with 6, 7, 8 or 9 (+91 is allowed)',
          });

          continue;
        }
        dto.phone_number = phoneCheck.phone;
        dto.phone = phoneCheck.phone;

        // ==========================
        // Branch Mapping & Validation
        // ==========================

        const branchInput = (dto.branch_name || dto.branch || '')
          .toString()
          .trim();

        if (!branchInput) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: 'Branch is required',
          });

          continue;
        }

        const branch = branches.find(
          (b: any) =>
            (b.label || '').toLowerCase() === branchInput.toLowerCase(),
        );

        if (!branch) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: `Branch '${branchInput}' is invalid or not found`,
          });

          continue;
        }

        // ==========================
        // Role Mapping & Validation
        // ==========================

        const roleInput = (dto.role_name || dto.role || '').toString().trim();

        if (!roleInput) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: 'Role is required',
          });

          continue;
        }

        const role = roles.find(
          (r: any) =>
            (r.role_name || '').toLowerCase() === roleInput.toLowerCase(),
        );

        if (!role) {
          errorUsers.push({
            ...dto,
            row: rowNo,
            reason: `Role '${roleInput}' is invalid or not found`,
          });

          continue;
        }

        // Imported users get access to their own branch (as Add New User does
        // when no extra branches are chosen); more can be added in Edit User.
        const branchAccess = new Set<number>([Number(branch.value)]);

        // prevent duplicates inside same import file
        existingEmailSet.add(email.toLowerCase());

        // ==========================
        // Department Mapping
        // ==========================

        const departmentEntry = departments.find(
          (d: any) =>
            d.label.toLowerCase() ===
            (dto.department_name || dto.department || '').toLowerCase(),
        );

        // ==========================
        // Designation Mapping
        // ==========================

        let designationEntry = null;

        if (departmentEntry?.children?.length) {
          designationEntry = departmentEntry.children.find(
            (des: any) =>
              des.designationName.toLowerCase() ===
              (dto.designation_name || dto.designation || '').toLowerCase(),
          );
        }

        // ==========================
        // Password & Flow Evaluation
        // ==========================
        const rawPassword =
          dto.password !== undefined && dto.password !== null
            ? String(dto.password).trim()
            : '';
        const isDirectCreate = Boolean(rawPassword);

        let hashedPassword: string | null = null;
        let forceReset = false;

        if (isDirectCreate) {
          if (
            rawPassword.length < 8 ||
            rawPassword.length > 128 ||
            !/[a-z]/.test(rawPassword) ||
            !/[A-Z]/.test(rawPassword) ||
            !/\d/.test(rawPassword)
          ) {
            errorUsers.push({
              ...dto,
              row: rowNo,
              reason:
                'Password must be at least 8 characters long and contain uppercase, lowercase, and a number',
            });
            continue;
          }

          forceReset = ['yes', 'true', '1'].includes(
            String(dto.force_password_change || '')
              .trim()
              .toLowerCase(),
          );
          hashedPassword = await hashPassword(rawPassword);
        }

        // ==========================
        // Prepare Login Payload
        // ==========================

        const loginPayload = this.registerUser.create({
          first_name: dto.first_name,

          last_name: dto.last_name,

          business_email: email,

          phone_number: dto.phone_number || dto.phone || null,

          organization_id: organizationId,

          org_billing_id: orgBillingId,

          invite_status: isDirectCreate
            ? InviteStatus.ACCEPTED
            : InviteStatus.INVITED,

          invite_expires_at: isDirectCreate
            ? null
            : new Date(Date.now() + 48 * 60 * 60 * 1000),

          password: hashedPassword,

          verified: isDirectCreate,

          passwordSet: isDirectCreate ? !forceReset : false,

          force_password_change: isDirectCreate ? forceReset : false,

          passwordReset: isDirectCreate ? (forceReset ? 'Y' : 'N') : 'Y',

          is_primary_user: 'N',

          organization: {
            organization_id: organizationId,
          },
        });

        registerUserPayloads.push(loginPayload);

        // ==========================
        // Store Meta Data
        // ==========================

        validUserMeta.push({
          dto,
          rowNo,
          branch,
          branchAccess: Array.from(branchAccess),
          departmentEntry,
          designationEntry,
          role,
          email,
          isDirectCreate,
        });

        createdCount++;
      } catch (error) {
        console.error('ERROR:', error.message);

        errorUsers.push({
          ...dto,
          row: rowNo,
          reason: safeErrorMessage(error),
        });
      }
    }

    // ==========================
    // Create Login + User per row, atomically (one transaction, one SAVEPOINT
    // per row): a row whose user insert fails no longer leaves its login
    // record behind (that blocked re-importing the same email).
    // ==========================

    const savedUserLogins: any[] = [];
    const savedUsers: any[] = [];
    const okMeta: any[] = [];

    if (registerUserPayloads.length) {
      const tenantSchema = this.requestContext.get<string>('schema');
      if (!tenantSchema || !/^org_[A-Za-z0-9_]+$/.test(tenantSchema)) {
        throw new BadRequestException(
          'Organization schema could not be resolved',
        );
      }

      const queryRunner = this.dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction();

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

        for (let i = 0; i < registerUserPayloads.length; i++) {
          const meta = validUserMeta[i];
          const savepoint = `bulk_user_row_${i}`;
          await queryRunner.query(`SAVEPOINT ${savepoint}`);

          try {
            const savedUserLogin: any = await registerRepo.save(
              registerUserPayloads[i],
            );

            const {
              dto,
              branch,
              branchAccess,
              departmentEntry,
              designationEntry,
              role,
              email,
            } = meta;

            const newUser = userRepo.create({
              emp_id: dto.employee_id || dto.emp_id || null,

              created_by: userId,

              first_name: dto.first_name,

              middle_name: dto.middle_name || '',

              last_name: dto.last_name,

              users_business_email: email,

              phone_number: dto.phone_number || dto.phone || null,

              branch_id: Number(branch.value),

              // own branch is always accessible
              branch_access: branchAccess,

              role_id: role.role_id,

              designation_id: designationEntry?.designationId ?? null,

              department_id: departmentEntry?.value ?? null,

              organization_id: organizationId,

              register_user_login_id: savedUserLogin.user_id,

              is_department_head: ['yes', 'true', '1'].includes(
                dto.is_department_head?.toString().toLowerCase(),
              )
                ? 1
                : 0,
            });

            const savedUser = await userRepo.save(newUser as any);

            await queryRunner.query(`RELEASE SAVEPOINT ${savepoint}`);
            savedUserLogins.push(savedUserLogin);
            savedUsers.push(savedUser);
            okMeta.push(meta);
          } catch (rowErr) {
            await queryRunner.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            errorUsers.push({
              ...meta.dto,
              row: meta.rowNo,
              reason:
                rowErr?.detail ||
                rowErr?.message ||
                'User could not be created',
            });
          }
        }

        await queryRunner.commitTransaction();
      } catch (txErr) {
        await queryRunner.rollbackTransaction();
        // nothing was kept — report every queued row as failed
        savedUserLogins.length = 0;
        savedUsers.length = 0;
        okMeta.length = 0;
        const alreadyReported = new Set(errorUsers.map((e: any) => e.row));
        validUserMeta
          .filter((meta) => !alreadyReported.has(meta.rowNo))
          .forEach((meta) =>
            errorUsers.push({
              ...meta.dto,
              row: meta.rowNo,
              reason: txErr?.message || 'User could not be created',
            }),
          );
      } finally {
        await queryRunner.release();
      }
    }

    // ==========================
    // Prepare Response
    // ==========================

    for (let i = 0; i < savedUsers.length; i++) {
      const savedUser = savedUsers[i];

      const savedUserLogin = savedUserLogins[i];

      const meta = okMeta[i];

      const formattedUserResponse = {
        ...savedUser,

        branch: meta.branch?.label || null,

        department: meta.departmentEntry?.label || null,

        designation: meta.designationEntry?.designationName || null,

        role: meta.role?.role_name || null,

        employee_id: savedUser.emp_id,

        // ==========================
        // Convert Department Head Flag
        // ==========================

        is_department_head: savedUser.is_department_head === 1 ? 'Yes' : 'No',
      };

      successUsers.push(formattedUserResponse);

      if (!meta.isDirectCreate) {
        notificationQueue.push({
          savedUser,
          savedUserLogin,
        });
      }
    }

    // ======================
    // REDIS UPDATE (REUSABLE)
    // ======================
    await this.redisService.delByPattern('organization-users:*');
    await this.redisService.delByPattern('organization-branches:*');
    if (savedUsers.length > 0) {
      await this.dropdownCache.invalidate(DROPDOWN.USER);
    }

    // ==========================
    // Update Usage Count
    // ==========================

    if (enableFeatureRestriction) {
      const totalUsersAfterInsert = await this.userRepository.count({
        where: {
          organization_id: organizationId,
          is_deleted: 0,
        },
      });

      try {
        await UsageUtil.updateUsageCountInBothPortals(
          organizationId,
          featureIdForUserCreation,
          totalUsersAfterInsert.toString(),
        );

      } catch (err) {
        console.error('⚠️ Usage update failed:', err.message);
      }
    }

    // ==========================
    // Send Notifications
    // ==========================
    await Promise.all(
      notificationQueue.map(async ({ savedUser, savedUserLogin }) => {
        try {
          const recipients: NotificationRecipient[] = [
            {
              recipient_type: 'user',
              recipient_id: String(savedUser.user_id),
              recipient_email: savedUser.users_business_email,
              recipient_contact: savedUser.phone_number,
            },
          ];

          const contextData = {
            updatedUser: {
              first_name: savedUser.first_name,

              last_name: savedUser.last_name,

              phone_number: savedUser.phone_number,

              created_by: creatorUser
                ? `${creatorUser.first_name} ${creatorUser.last_name}`
                : '',

              redirection_link: await buildPasswordLink(
                savedUserLogin,
                'invite',
              ),

              users_business_email: savedUserLogin.business_email,

              temp_password: null,
            },
          };

          await this.notificationHelper.triggerEventNotification({
            eventId: 36,

            contextData,

            recipients,

            meta: {
              trace_id: `USER_CREATE_${savedUser.user_id}`,
            },
          });

        } catch (error) {
          console.error(
            `⚠️ Email failed for ${savedUser.users_business_email}`,
            error.message,
          );
        }
      }),
    );

    // ==========================
    // Final Response
    // ==========================

    // NA-2842: message reflects what actually happened
    const totalRows = dtos.length;
    const created = successUsers.length;
    const failed = errorUsers.length;
    const message =
      created === 0
        ? `Import failed: none of the ${totalRows} users were imported`
        : failed > 0
          ? `${created} of ${totalRows} users imported, ${failed} failed`
          : `All ${created} users imported successfully`;

    return {
      status: created ? HttpStatus.CREATED : HttpStatus.CONFLICT,
      success: created > 0,
      message,

      data: {
        total_rows: totalRows,

        created_count: created,

        failed_count: failed,

        created_records: successUsers,

        error_records: errorUsers,
      },
    };
  }

  async exportFilteredExcelForUsers(
    dto: ListViewDtoForExcleExport,
    branchIds: number[] = [],
    loginUserId: number | null = null,
  ): Promise<Buffer> {
    try {
      const searchArray = dto.search || [];
      const filters = dto.filters || [];
      const sortArray = dto.sort || [];
      const selectedIds = dto.selectedIds || [];
      const excludeIds = dto.excludeIds || [];
      const isSelectAll = (dto as any).isSelectAll || false;

      // ---------------- BASE QUERY ----------------
      const query = this.userRepository
        .createQueryBuilder('user')
        .leftJoinAndSelect('user.user_role', 'role')
        .leftJoinAndSelect('user.user_department', 'department')
        .leftJoinAndSelect('user.user_designation', 'designation')
        .leftJoinAndMapOne(
          'user.branchList',
          Branch,
          'branch',
          'branch.branch_id = user.branch_id',
        )
        .leftJoinAndSelect('user.userLogintable', 'publicLogin')
        .where('user.is_deleted = 0');

      // ---------------- BRANCH SCOPE (same rule as the list) ----------------
      const exportScope = scopeIntegers(branchIds);
      if (exportScope.length) {
        query.andWhere(
          '(user.branch_id IN (:...exportScopeBranchIds) OR user.register_user_login_id = :exportScopeLoginId)',
          {
            exportScopeBranchIds: exportScope,
            exportScopeLoginId: loginUserId,
          },
        );
      }

      // ---------------- SELECTED / EXCLUDE IDS ----------------
      if (isSelectAll) {
        if (excludeIds.length) {
          const numericExcludeIds = excludeIds
            .map(Number)
            .filter((n) => !isNaN(n));
          if (numericExcludeIds.length) {
            query.andWhere('user.user_id NOT IN (:...numericExcludeIds)', {
              numericExcludeIds,
            });
          }
        }
      } else if (selectedIds.length) {
        const numericSelectedIds = selectedIds
          .map(Number)
          .filter((n) => !isNaN(n));
        if (numericSelectedIds.length) {
          query.andWhere('user.user_id IN (:...numericSelectedIds)', {
            numericSelectedIds,
          });
        }
      }

      // ---------------- SEARCH ----------------
      searchArray.forEach((s, index) => {
        if (!s.values?.length) return;

        const value = s.values
          .map((v) => String(v).trim())
          .filter(Boolean)
          .join(' ');
        if (!value) return;

        query.andWhere(
          `(
          user.first_name ILIKE :s${index} OR
          user.last_name ILIKE :s${index} OR
          user.users_business_email ILIKE :s${index} OR
          user.phone_number ILIKE :s${index} OR
          role.role_name ILIKE :s${index} OR
          branch.branch_name ILIKE :s${index} OR
          CAST(user.emp_id AS TEXT) ILIKE :s${index}
        )`,
          { [`s${index}`]: `%${escapeLike(value)}%` },
        );
      });

      // ---------------- FILTERS ----------------
      for (const f of filters) {
        if (!Array.isArray(f.values) || f.values.length === 0) continue;

        const values = f.values
          .map((v) => String(v).trim())
          .filter((v) => v && v.toLowerCase() !== 'all');

        if (!values.length) continue;

        switch (f.column) {
          case 'status': {
            const statusValues: number[] = [];
            if (values.includes('1') || values.includes('Active'))
              statusValues.push(1);
            if (values.includes('2') || values.includes('Inactive'))
              statusValues.push(0);

            if (statusValues.length === 1) {
              query.andWhere('user.is_active = :isActive', {
                isActive: statusValues[0],
              });
            }
            break;
          }
          case 'role_id':
          case 'role':
            query.andWhere('user.role_id IN (:...roleIds)', {
              roleIds: values.map(Number),
            });
            break;
          case 'department_id':
          case 'department':
            query.andWhere('user.department_id IN (:...deptIds)', {
              deptIds: values.map(Number),
            });
            break;
          case 'branch_id':
          case 'branch':
            query.andWhere('user.branch_id IN (:...branchIds)', {
              branchIds: values.map(Number),
            });
            break;
        }
      }

      // ---------------- SORTING ----------------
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
        // Same expression as the list (fetchOrganizationUsers2) so the export
        // follows the order on screen.
        status: `(CASE
          WHEN user.is_active = 0 THEN 'INACTIVE'
          WHEN publicLogin.invite_status = '${InviteStatus.ACCEPTED}' THEN 'ACTIVE'
          WHEN publicLogin.invite_status = '${InviteStatus.EXPIRED}'
            OR (publicLogin.invite_status = '${InviteStatus.INVITED}' AND publicLogin.invite_expires_at < NOW()) THEN 'REINVITE'
          WHEN publicLogin.invite_status = '${InviteStatus.INVITED}' THEN 'INVITED'
          ELSE 'ACTIVE'
        END)`,
        last_login: 'user.last_login',
      };

      if (sortArray.length > 0) {
        // Columns the list cannot sort in SQL used to become `user.<column>` here and break the export.
        // The list (fetchOrganizationUsers2 → buildKeyset) falls back to first_name
        // in the requested direction for those, so the export does the same.
        // user_id is the last key so the order is stable.
        sortArray.forEach((s) => {
          if (!s.column) return;
          const dbCol = sortableMap[s.column] || 'user.first_name';
          // blanks (never logged in) are the lowest value, as on the list
          query.addOrderBy(
            dbCol,
            statusSortOrder(
              dbCol,
              s.order?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC',
            ),
            s.order?.toUpperCase() === 'DESC' ? 'NULLS LAST' : 'NULLS FIRST',
          );
        });
        query.addOrderBy(
          'user.user_id',
          sortArray[0]?.order?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC',
        );
      } else {
        query.orderBy('user.first_name', 'ASC');
      }

      // ---------------- FETCH DATA ----------------
      const users = await query.getMany();

      // ---------------- EXCEL GENERATION ----------------
      const workbook = await XlsxPopulate.fromBlankAsync();
      const sheet = workbook.sheet(0);
      sheet.name('Users');

      const headers = [
        'Sr. No.',
        'First Name',
        'Middle Name',
        'Last Name',
        'Email',
        'Phone',
        'Branch',
        'Department',
        'Designation',
        'Role',
        'Status',
        'Created At',
        'Last Login',
      ];

      headers.forEach((header, index) => {
        sheet
          .cell(1, index + 1)
          .value(header)
          .style({ bold: true });
      });

      users.forEach((user, index) => {
        sheet.cell(index + 2, 1).value(index + 1);
        sheet.cell(index + 2, 2).value(user.first_name || '');
        sheet.cell(index + 2, 3).value(user.middle_name || '');
        sheet.cell(index + 2, 4).value(user.last_name || '');
        sheet.cell(index + 2, 5).value(user.users_business_email || '');
        sheet.cell(index + 2, 6).value(user.phone_number || '');
        sheet
          .cell(index + 2, 7)
          .value((user as any).branchList?.branch_name || '');
        sheet
          .cell(index + 2, 8)
          .value(user.user_department?.department_name || '');
        sheet
          .cell(index + 2, 9)
          .value(user.user_designation?.designation_name || '');
        sheet.cell(index + 2, 10).value(user.user_role?.role_name || '');

        // Same four labels as the list, which is what the status sort orders by
        const login = user.userLogintable;
        const inviteExpired =
          login?.invite_status === InviteStatus.EXPIRED ||
          (login?.invite_status === InviteStatus.INVITED &&
            !!login.invite_expires_at &&
            new Date(login.invite_expires_at) < new Date());
        sheet
          .cell(index + 2, 11)
          .value(
            !user.is_active
              ? 'Inactive'
              : login?.invite_status === InviteStatus.ACCEPTED
                ? 'Active'
                : inviteExpired
                  ? 'Reinvite'
                  : login?.invite_status === InviteStatus.INVITED
                    ? 'Invited'
                    : 'Active',
          );
        sheet
          .cell(index + 2, 12)
          .value(
            user.created_at ? new Date(user.created_at).toLocaleString() : '',
          );
        sheet
          .cell(index + 2, 13)
          .value(
            user.last_login ? new Date(user.last_login).toLocaleString() : '',
          );
      });

      headers.forEach((_, i) =>
        sheet.column(i + 1).width(headers[i].length + 10),
      );

      formatExcelTable(sheet);
      return await workbook.outputAsync();
    } catch (error) {
      console.error('Error exporting users:', error);
      throw new BadRequestException(
        `Error exporting users: ${safeErrorMessage(error)}`,
      );
    }
  }
}
