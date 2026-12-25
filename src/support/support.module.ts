import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HttpModule } from '@nestjs/axios';

import { SupportService } from './support.service';
import { SupportController } from './support.controller';

import { MailService } from 'src/common/mail/mail.service';
import { MailConfigService } from 'src/common/mail/mail-config.service';
import { MailModule } from 'src/common/mail/mail.module'; // ✅ MailModule
import { OrganizationService } from 'src/organization_register/organization.service';

// Entities & Repositories
import { UserRepository } from 'src/user/user.repository';
import { User } from 'src/organizational-profile/entity/organizational-user.entity';
import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';
import { Session } from 'src/organizational-profile/public_schema_entity/sessions.entity';
import { MailConfig } from 'src/common/mail/entities/email-config.entity'; // ✅ Add MailConfig entity
import { AssetLimitation } from 'src/organizational-profile/public_schema_entity/asset-limitation.entity';
import { SupportTicket } from './entities/support-ticket.entity';
import { RegisterOrganization } from 'src/organization_register/entities/register-organization.entity';

import { JwtModule } from '@nestjs/jwt';
import { OrganizationSetupProgress } from './entities/organization-setup-progress.entity';
import { UserSetupProgress } from './entities/user-setup-progress.entity';
import { NotificationModule } from 'src/common/notifications/notification.module';
import { AuthModule } from 'src/auth/auth.module';
import { PermissionGuard } from 'src/auth/permission.guard';
import { PolicyBuilderModule } from 'src/organizational-profile/policy-builder.module';

@Module({

  imports: [
    JwtModule.register({
      secret: process.env.JWT_SECRET, // Use environment variable
      signOptions: { expiresIn:process.env.JWT_EXPIRATION },
    }),
    HttpModule, // HttpService provider
    MailModule, // MailModule exports MailService & MailConfigService
    TypeOrmModule.forFeature([
      User,
      UserRepository,
      RegisterUserLogin,
      Session,
      MailConfig, // ✅ Required for MailConfigService injection
            RegisterOrganization,

      AssetLimitation,
      SupportTicket,
      OrganizationSetupProgress,
      UserSetupProgress
    ]),NotificationModule,
               forwardRef(() => AuthModule),
               PolicyBuilderModule,

  ],
  controllers: [SupportController],
  providers: [
    SupportService,
    PermissionGuard,
    MailService,
    MailConfigService, // ✅ Now it can inject MailConfigRepository
    OrganizationService,
  ],
  exports: [SupportService],
})
export class SupportModule {}
