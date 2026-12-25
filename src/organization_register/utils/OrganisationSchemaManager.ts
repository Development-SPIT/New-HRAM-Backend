import { HttpService } from '@nestjs/axios';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { firstValueFrom } from 'rxjs';
import { DataSource } from 'typeorm';

import { buildInternalHeaders } from 'src/auth/internal-hmac';
import { HRMS_PRODUCT_ID, isBillingReadyForHrms } from 'src/common/config/billing-product';
import {
  NotificationHelper,
  NotificationRecipient,
} from 'src/common/notifications/notifications.helper';
import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';

import { adminDefaultPermission } from '../default_permissions/AdminDefaultPermission';
import { SuperAdminDefaultPermission } from '../default_permissions/SuperAdminDefaultPermissions';
import { userDefaultPermission } from '../default_permissions/UserDefaultPermission';
import { BranchesScript } from '../onboarding_sql_scripts/branches';
import { CasbinRuleScript } from '../onboarding_sql_scripts/casbinRule';
import { ConstraintsScript } from '../onboarding_sql_scripts/constraints';
import { DepartmentsScript } from '../onboarding_sql_scripts/departments';
import { DesignationScript } from '../onboarding_sql_scripts/designation';
import { EnumScript } from '../onboarding_sql_scripts/enumsscripts';
import { GlobalIndexesScript } from '../onboarding_sql_scripts/indexes_script';
import { ModuleSubmoduleActionsScript } from '../onboarding_sql_scripts/moduleActionMapping';
import { OrganizationProfileScript } from '../onboarding_sql_scripts/organization_profile';
import { OrganizationRolesScript } from '../onboarding_sql_scripts/organization_roles';
import { OrganizationSetupProgressScript } from '../onboarding_sql_scripts/organizationsetupprogress';
import { UpdateOrganizationProgressFunctionScript } from '../onboarding_sql_scripts/orgprogressfunctionscript';
import { OrgStatsScript } from '../onboarding_sql_scripts/orgstats';
import { ActionsScript } from '../onboarding_sql_scripts/permissionActions';
import { DomainsScript } from '../onboarding_sql_scripts/permissionDomain';
import { PermissionModuleScript } from '../onboarding_sql_scripts/permissionModule';
import { SubModuleScript } from '../onboarding_sql_scripts/permissionSubModule';
import { PolicyAttributesScript } from '../onboarding_sql_scripts/policyAttributes';
import { SpecialPermissionsScript } from '../onboarding_sql_scripts/special-permission-master';
import { SupportTicketTablesService } from '../onboarding_sql_scripts/support-tickets';
import { UserScript } from '../onboarding_sql_scripts/users';
import { UserSetupProgressScript } from '../onboarding_sql_scripts/usersetupprogress';

const SCHEMA_NAME = /^org_[a-z0-9_]{1,50}$/;

export class OrganizationSchemaManager {
  constructor(
    private readonly dataSource: DataSource,
    private readonly httpService: HttpService,
    private readonly notificationHelper: NotificationHelper,
  ) {}

  /**
   * Creates the database schema of a new organization, then links it to
   * Billing and sends the first sign-in details.
   */
  async createOrganizationSchemaAndTables(
    user: RegisterUserLogin,
  ): Promise<void> {
    const temporaryPassword = randomBytes(12).toString('base64url');

    await this.createSchema(user, await this.hashPassword(temporaryPassword));

    // The organization exists from here on. Billing and e-mail errors are
    // logged and do not undo it, as in Asset.
    if (isBillingReadyForHrms()) {
      await this.syncBillingLimitations(user);
    }
    await this.sendOnboardingNotifications(user, temporaryPassword);
  }

  private async hashPassword(password: string): Promise<string> {
    const salt = await bcrypt.genSalt(12);
    return bcrypt.hash(password, salt);
  }

  /**
   * Runs every script in one transaction. When a script fails nothing is left
   * behind: no half-built schema, and the user stays unverified and can retry.
   */
  private async createSchema(
    user: RegisterUserLogin,
    hashedPassword: string,
  ): Promise<void> {
    const schemaName = `org_${user.organization.organization_schema_name}`;
    if (!SCHEMA_NAME.test(schemaName)) {
      throw new Error('Invalid organization schema name.');
    }

    await this.dataSource.transaction(async (manager) => {
      // The scripts only call `query`, which the transaction manager has too.
      const db = manager as unknown as DataSource;

      user.verified = true;
      user.otp = null;
      user.otp_expiry = null;
      user.password = hashedPassword;
      await manager.getRepository(RegisterUserLogin).save(user);

      // Without IF NOT EXISTS: a schema with this name holds another
      // organization's data and must never be reused.
      await db.query(`CREATE SCHEMA ${schemaName}`);
      await new EnumScript(db).createAllEnums(schemaName);

      const profile = new OrganizationProfileScript(db);
      await profile.createOrganizationProfileTable(schemaName);
      await profile.insertOrganizationProfileTable(schemaName, user);

      const roles = new OrganizationRolesScript(db);
      await roles.createOrganizationRolesTable(schemaName);

      const domains = new DomainsScript(db);
      await domains.createDomainTable(schemaName);
      await domains.insertDomainDefaults(schemaName);

      const actions = new ActionsScript(db);
      await actions.createActionTable(schemaName);
      await actions.insertDefaultActions(schemaName);

      const modules = new PermissionModuleScript(db);
      await modules.createPermissionModuleTable(schemaName);
      await modules.insertDefaultModules(schemaName);

      const submodules = new SubModuleScript(db);
      await submodules.createSubModuleTable(schemaName);
      await submodules.insertDefaultSubmodules(schemaName);

      const moduleActions = new ModuleSubmoduleActionsScript(db);
      await moduleActions.createModuleSubmoduleActionsTable(schemaName);
      await moduleActions.insertModuleSubmoduleActions(schemaName);

      const casbinRules = new CasbinRuleScript(db);
      await casbinRules.createCasbinRuleTable(schemaName);

      const specialPermissions = new SpecialPermissionsScript(db);
      await specialPermissions.createSpecialPermissionsMaster(schemaName);

      const users = new UserScript(db);
      await users.createUserTable(schemaName);
      await new DepartmentsScript(db).createDepartmentsTable(schemaName);
      await new DesignationScript(db).createDesignationTable(schemaName);
      await new BranchesScript(db).createBranchesTable(schemaName);

      // User keeps id 4, as in Asset: new users without a role get id 4.
      await roles.insertOrganizationRolesTable(schemaName, [
        {
          role_id: 1,
          role_name: 'Super Admin',
          role_description:
            'Full-access role that manages subscription, global settings, and overall system control.',
        },
        {
          role_id: 2,
          role_name: 'Admin',
          role_description:
            'Admin manages system settings, users, and master data for their assigned branch and oversees branch-level operations.',
        },
        {
          role_id: 4,
          role_name: 'User',
          role_description: 'Views and manages only their own profile.',
        },
      ]);
      await casbinRules.insertCasbinRuleTable(schemaName, [
        { role_id: 1, permission: SuperAdminDefaultPermission },
        { role_id: 2, permission: adminDefaultPermission },
        { role_id: 4, permission: userDefaultPermission },
      ]);
      await specialPermissions.insertDefaultSpecialPermissions(schemaName);

      const policyAttributes = new PolicyAttributesScript(db);
      await policyAttributes.createPolicyAttributesTable(schemaName);
      await policyAttributes.insertDefaultPolicyAttributes(schemaName);

      // The person who registers the organization is its Super Admin.
      await users.insertUserTable(schemaName, { ...user, role_id: 1 });

      await new OrgStatsScript(db).createOrgStatsTable(schemaName);
      await new SupportTicketTablesService(db).createSupportTicketTable(
        schemaName,
      );

      // The trigger on user_setup_progress needs the function, and the
      // function writes to organization_setup_progress.
      await new OrganizationSetupProgressScript(
        db,
      ).createOrganizationSetupProgressTable(schemaName);
      await new UpdateOrganizationProgressFunctionScript(
        db,
      ).createUpdateOrganizationProgressFunction(schemaName);
      await new UserSetupProgressScript(db).createUserSetupProgressTable(
        schemaName,
      );

      await new ConstraintsScript(db).addAllConstraints(schemaName);
      await new GlobalIndexesScript(db).createAllIndexes(schemaName);
    });
  }

  /** Copies the plan limits of the organization from Billing. */
  private async syncBillingLimitations(user: RegisterUserLogin): Promise<void> {
    try {
      const response = await this.postInternal(
        process.env.BILLING_API_URL,
        '/organizational-profile/asset-org-limitations',
        {
          userId: user.user_id,
          orgId: user.org_billing_id,
          productId: HRMS_PRODUCT_ID,
        },
      );
      const limitations = response.data?.data ?? [];
      if (limitations.length === 0) {
        console.warn(
          `No limitations found for billing org ${user.org_billing_id}`,
        );
        return;
      }
      await this.postInternal(
        process.env.HRMS_API_URL,
        '/organization/store-asset-limitations',
        {
          orgId: user.organization.organization_id,
          billingOrgId: user.org_billing_id,
          limitations,
        },
      );
    } catch (error) {
      console.error('Failed to sync plan limitations:', error.message);
    }
  }

  private postInternal(baseUrl: string, path: string, body: object) {
    return firstValueFrom(
      this.httpService.post(`${baseUrl}${path}`, body, {
        headers: buildInternalHeaders('POST', path, body),
      }),
    );
  }

  private async sendOnboardingNotifications(
    user: RegisterUserLogin,
    temporaryPassword: string,
  ): Promise<void> {
    const recipients: NotificationRecipient[] = [
      {
        recipient_type: 'user',
        recipient_id: String(user.user_id),
        recipient_email: user.business_email,
        recipient_contact: user.phone_number,
      },
    ];

    try {
      const USER_CREATED_EVENT_ID = 58;
      await this.notificationHelper.triggerEventNotification({
        eventId: USER_CREATED_EVENT_ID,
        contextData: {
          updatedUser: {
            first_name: user.first_name || '',
            last_name: user.last_name || '',
            phone_number: user.phone_number || '',
            created_by: 'System',
            redirection_link: `${process.env.CLIENT_ORIGIN_URL}/sign-in`,
            users_business_email: user.business_email,
            temp_password: temporaryPassword,
          },
        },
        recipients,
        meta: { trace_id: `USER_CREATE_${user.user_id}` },
      });

      const ORGANIZATION_ONBOARDING_EVENT_ID = 2;
      await this.notificationHelper.triggerEventNotification({
        eventId: ORGANIZATION_ONBOARDING_EVENT_ID,
        contextData: {
          updatedUser: {
            first_name: user.first_name,
            last_name: user.last_name,
            trialUrl: `${process.env.CLIENT_ORIGIN_URL}/organization-profile`,
          },
        },
        recipients: user.business_email ? recipients : [],
        meta: { trace_id: String(user.user_id) },
      });
    } catch (error) {
      console.error('Onboarding notification failed:', error.message);
    }
  }
}
