import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiKeyGuard } from './api-key.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginAttemptsService } from './login-attempts.service';
import { PermissionGuard } from './permission.guard';
import { AnyPermissionGuard } from './any-permission.guard';

import { UserRepository } from '../user/user.repository';
// import { User } from '../user/user.entity';
import * as fs from 'fs';
import * as path from 'path';
import { MailModule } from 'src/common/mail/mail.module'; // ✅ Import MailModule
import { Subscription } from 'src/organization_register/entities/public_subscription.entity';
import { User } from 'src/organizational-profile/entity/organizational-user.entity';
import { Session } from 'src/organizational-profile/public_schema_entity/sessions.entity';
import { ConfigModule } from '../config/config.module';
import { ConfigRepository } from '../config/config.repository'; // Import ConfigRepository
import { RegisterUserLogin } from '../organization_register/entities/register-user-login.entity';
// import { OrganizationRolesPermissionModule } from 'src/organization_roles_permission/organization_roles_permission.module';
import { SmsModule } from 'src/common/sms/sms.module';
import { OrganizationalProfile } from 'src/organizational-profile/entity/organizational-profile.entity';
// import { OrganizationalProfileModule } from 'src/organizational-profile/organizational-profile.module';
import { CasbinRule } from 'src/organizational-profile/entity/policy-builder/casbin-rule.entity';
import { SubModule } from 'src/organizational-profile/entity/policy-builder/submodule.entity';
import { OrganizationalProfileModule } from 'src/organizational-profile/organizational-profile.module';

import { RequestContextModule } from 'src/common/context/request-context.module';
import { RequestContextService } from 'src/common/context/request-context.service';
import { NotificationModule } from 'src/common/notifications/notification.module';
import { NotificationHelper } from 'src/common/notifications/notifications.helper';
import { RedisService } from 'src/common/redis/redis.service';
import { Roles } from 'src/organization_roles_permission/entity/role.entity';
import { CasbinEnforcerService } from 'src/organizational-profile/casbin/casbin-enforcer.service';
import { Action } from 'src/organizational-profile/entity/policy-builder/action.entity';
import { Domain } from 'src/organizational-profile/entity/policy-builder/domain.entity';
import { ModuleSubmoduleAction } from 'src/organizational-profile/entity/policy-builder/module-submodule-action.entity';
import { Module as ModuleEntity } from 'src/organizational-profile/entity/policy-builder/module.entity';
import { PolicyAttribute } from 'src/organizational-profile/entity/policy-builder/policy-attribute.entity';
import { SpecialPermissionsMaster } from 'src/organizational-profile/entity/policy-builder/special-permission-master';
import { PolicyBuilderService } from 'src/organizational-profile/policy-builder.service';
import { TokenService } from './token.service';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtAuthGuard,
    LoginAttemptsService,
    PermissionGuard,
    AnyPermissionGuard,
    TokenService,
    UserRepository,
    ApiKeyGuard,
    RegisterUserLogin,
    Session,
    RedisService,
    CasbinEnforcerService,
    PolicyBuilderService,
    NotificationHelper,
    RequestContextService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AnyPermissionGuard,
    },
  ],
  imports: [
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule, OrganizationalProfileModule, CasbinRule,
        SubModule, ModuleEntity, NotificationModule,
        RequestContextModule

      ], // Ensure ConfigModule is available
      useFactory: async () => ({
        secret: process.env.JWT_ACCESS_SECRET_KEY, // Secret for JWT signing
        signOptions: { expiresIn: process.env.JWT_ACCESS_EXPIRATION }, // Set token expiration
      }),

    }),
    TypeOrmModule.forFeature([
      UserRepository,
      RegisterUserLogin,
      Subscription,
      Session,
      User,
      OrganizationalProfile,
      CasbinRule,
      ModuleEntity,
      SubModule,
      Action,
      Domain,
      PolicyAttribute,
      PolicyBuilderService,
      Roles,
      ModuleSubmoduleAction,
      SpecialPermissionsMaster
    ]),
    MailModule,
    SmsModule,
    OrganizationalProfileModule
  ],
  exports: [AuthService, Session, JwtAuthGuard, PermissionGuard, TokenService, JwtModule, UserRepository, TypeOrmModule],
})
export class AuthModule { }
