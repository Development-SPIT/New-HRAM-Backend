import { forwardRef, Module } from '@nestjs/common';

import { TypeOrmModule } from '@nestjs/typeorm';
import { Department } from './entity/department.entity'; // Import Department entity
import { OrganizationalProfile } from './entity/organizational-profile.entity';
import { User } from './entity/organizational-user.entity'; // Import Department entity

import { OrganizationalProfileController } from './organizational-profile.controller';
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
// import { User } from '../user/user.entity'; // Import Department entity
import { DepartmentConifg } from './public_schema_entity/department-config.entity';
import { DesignationsConfig } from './public_schema_entity/designations-config.entity';
import { IndustryTypes } from './public_schema_entity/industry-types.entity';

import { JwtModule } from '@nestjs/jwt';
import { DatabaseModule } from '../dynamic-schema/database.module'; // Import DatabaseModule
import { UserRepository } from '../user/user.repository'; // Import your UserRepository

import * as dotenv from 'dotenv';
import { Branch } from './entity/branches.entity';
import { Designations } from './entity/designations.entity';
// import { Roles } from './entity/roles.entity';
import { RegisterOrganization } from 'src/organization_register/entities/register-organization.entity';
import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';

import { AuthModule } from 'src/auth/auth.module';
import { MailModule } from 'src/common/mail/mail.module';
import { RolesPermissionsModule } from 'src/roles_permissions/roles_permissions.module';
import { OrgStat } from './entity/orgnization-stats.entity';
import { Pincodes } from './public_schema_entity/pincode.entity';
import { Session } from './public_schema_entity/sessions.entity';
import { RedisService } from 'src/common/redis/redis.service';

import { HttpModule } from '@nestjs/axios';
import { RequestContextModule } from 'src/common/context/request-context.module';
import { NotificationHelper } from 'src/common/notifications/notifications.helper';
import { OrganizationRolesPermissionModule } from 'src/organization_roles_permission/organization_roles_permission.module';
import { RolesPermission } from 'src/roles_permissions/entities/roles_permission.entity';
import { Module as ModuleEntity } from './entity/policy-builder/module.entity';
import { PolicyBuilderModule } from './policy-builder.module';
import { AssetLimitation } from './public_schema_entity/asset-limitation.entity';
import { InAppNotifications } from './public_schema_entity/in_app_notifications.entity';
import { RolesPermissionsService } from 'src/roles_permissions/roles_permissions.service';
import { Roles } from 'src/organization_roles_permission/entity/role.entity';
dotenv.config(); // Load the .env file

@Module({
  imports: [
    JwtModule.register({
      secret: process.env.JWT_SECRET, // Use environment variable
      signOptions: { expiresIn: process.env.JWT_EXPIRATION },
    }),
    TypeOrmModule.forFeature([
      OrganizationalProfile, Branch, Department, Designations, User, OrgStat,
      ModuleEntity, Roles, RolesPermission,
      RegisterUserLogin, RegisterOrganization, Session,
      IndustryTypes, DepartmentConifg, DesignationsConfig, Pincodes,
      AssetLimitation, InAppNotifications,
    ]),
    DatabaseModule,
    PolicyBuilderModule,
    MailModule,
    HttpModule,
    forwardRef(() => AuthModule),   
    RolesPermissionsModule, OrganizationRolesPermissionModule, RequestContextModule,
  ],
  controllers: [OrganizationalProfileController],
  providers: [
    UserRepository, RedisService, NotificationHelper, RolesPermissionsService,
    OrganizationService,
    BranchService,
    DepartmentService,
    DesignationService,
    OrganizationUserService,
    UserPasswordService,
    UserProfileService,
    UserImportExportService,
    InAppNotificationService,
    BillingRestrictionService,
  ],
  exports: [OrganizationService],
})
export class OrganizationalProfileModule { }

