// policy-builder.module.ts
import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { PolicyBuilderService } from './policy-builder.service';
import { PolicyBuilderController } from './policy-builder.controller';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entity/organizational-user.entity';
import { CasbinRule } from './entity/policy-builder/casbin-rule.entity';
import { PolicyAttribute } from './entity/policy-builder/policy-attribute.entity';
import { Domain } from './entity/policy-builder/domain.entity';
import { Action } from './entity/policy-builder/action.entity';
import { SubModule } from './entity/policy-builder/submodule.entity';
import { HttpModule } from '@nestjs/axios';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { CasbinEnforcerService } from './casbin/casbin-enforcer.service';
import { OrganizationalProfileModule } from './organizational-profile.module';
import { Module as ModuleEntity } from './entity/policy-builder/module.entity';
import { Roles } from 'src/organization_roles_permission/entity/role.entity';
import { ModuleSubmoduleAction } from './entity/policy-builder/module-submodule-action.entity';
import { SpecialPermissionsMaster } from './entity/policy-builder/special-permission-master';
@Module({
   imports: [
    forwardRef(() => AuthModule),
      ConfigModule.forRoot({ isGlobal: true }),
      TypeOrmModule.forFeature([ SubModule,Action,
         Domain,PolicyAttribute,
         CasbinRule,ModuleEntity,
         Roles,
         ModuleSubmoduleAction,
        SpecialPermissionsMaster]),
      TypeOrmModule,
      JwtModule,
      HttpModule,
    ],
  controllers: [PolicyBuilderController],
  providers: [PolicyBuilderService, CasbinEnforcerService,JwtService],
  exports: [
    CasbinEnforcerService,
    PolicyBuilderService,
    ],
})
export class PolicyBuilderModule {}
