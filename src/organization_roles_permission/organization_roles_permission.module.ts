import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from 'src/organizational-profile/entity/organizational-user.entity';
import { JwtModule } from '@nestjs/jwt';

import { Roles } from './entity/role.entity';
import { DatabaseModule } from '../dynamic-schema/database.module'; // Import DatabaseModule
import { UserRepository } from '../user/user.repository'; // Import your UserRepository
import { Session } from 'src/organizational-profile/public_schema_entity/sessions.entity';
import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';
import { NotificationModule } from "src/common/notifications/notification.module";
import { RequestContextModule } from "src/common/context/request-context.module";

import { NotificationHelper } from "src/common/notifications/notifications.helper";
import { AuthModule } from 'src/auth/auth.module';
import { RedisModule } from 'src/common/redis/redis.module';
@Module({
  imports: [
    JwtModule.register({
      secret: process.env.JWT_SECRET, // Use environment variable
      signOptions: { expiresIn:process.env.JWT_EXPIRATION },
    }),
    TypeOrmModule.forFeature([User, Roles, Session, RegisterUserLogin ]),DatabaseModule,   
    NotificationModule,
    RequestContextModule,
    RedisModule,
    forwardRef(() => AuthModule),
  ],
  providers: [ UserRepository,  NotificationHelper]

})
export class OrganizationRolesPermissionModule {}
