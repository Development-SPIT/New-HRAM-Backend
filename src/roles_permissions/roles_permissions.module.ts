import { forwardRef, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import * as dotenv from 'dotenv';
import { AuthModule } from 'src/auth/auth.module';
import { RedisModule } from 'src/common/redis/redis.module';
import { User } from 'src/organizational-profile/entity/organizational-user.entity';
import { Session } from 'src/organizational-profile/public_schema_entity/sessions.entity';
import { UserRepository } from 'src/user/user.repository';
import { DatabaseModule } from '../dynamic-schema/database.module'; // Import DatabaseModule
import { RegisterUserLogin } from '../organization_register/entities/register-user-login.entity';
import { RolesPermission } from './entities/roles_permission.entity';
import { RolesPermissionsController } from './roles_permissions.controller';
import { RolesPermissionsService } from './roles_permissions.service';
import { Roles } from 'src/organization_roles_permission/entity/role.entity';
import { NotificationModule } from 'src/common/notifications/notification.module';


dotenv.config(); // Load the .env file

@Module({
  imports: [
    JwtModule.register({
      secret: process.env.JWT_SECRET, // Use environment variable
      signOptions: { expiresIn: process.env.JWT_EXPIRATION },
    }),
    TypeOrmModule.forFeature([RolesPermission, User,
      UserRepository, Session, RegisterUserLogin, Roles]), DatabaseModule, RedisModule,
    forwardRef(() => AuthModule),NotificationModule

  ],
  controllers: [RolesPermissionsController],
  providers: [RolesPermissionsService],
  exports: [RolesPermissionsService]
})
export class RolesPermissionsModule { }
