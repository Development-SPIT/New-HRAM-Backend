import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import cookieParser from 'cookie-parser';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { accountThrottler, UserThrottlerGuard } from './auth/account-throttle';
import { AuthModule } from './auth/auth.module';
import { buildDbSsl } from './common/config/db-ssl';
import { OrgContextMiddleware } from './common/context/org-context.middleware';
import { RequestContextModule } from './common/context/request-context.module';
import { InvitationCronModule } from './common/cron_jobs/cronjob.module';
import { AuditTrailInterceptor } from './common/logging/audit-trail.interceptor';
import { MailModule } from './common/mail/mail.module';
import { NotificationModule } from './common/notifications/notification.module';
import { DropdownCacheModule } from './common/redis/dropdown-cache.module';
import { RedisModule } from './common/redis/redis.module';
import { SmsModule } from './common/sms/sms.module';
import { TenantSearchPathService } from './common/tenant/tenant-search-path';
import { DatabaseModule } from './dynamic-schema/database.module';
import { SetSchemaMiddleware } from './dynamic-schema/set-schema.middleware';
import { OrganizationModule } from './organization_register/organization.module';
import { OrganizationRolesPermissionModule } from './organization_roles_permission/organization_roles_permission.module';
import { OrganizationalProfileModule } from './organizational-profile/organizational-profile.module';
import { PolicyBuilderModule } from './organizational-profile/policy-builder.module';
import { RolesPermissionsModule } from './roles_permissions/roles_permissions.module';
import { SupportModule } from './support/support.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('DB_HOST'),
        port: configService.get<number>('DB_PORT'),
        username: configService.get<string>('DB_USERNAME'),
        password: configService.get<string>('DB_PASSWORD'),
        database: configService.get<string>('DB_DATABASE'),
        autoLoadEntities: true,
        synchronize: false,
        // Full query logs contain personal data, so they are opt-in (DB_LOGGING=true).
        logging: process.env.DB_LOGGING === 'true' ? true : ['warn', 'migration'],
        // TLS to Postgres: only when DB_SSL=true (see common/config/db-ssl.ts).
        ssl: buildDbSsl(),
        extra: { max: Number(process.env.DB_POOL_MAX) || 10 },
      }),
      inject: [ConfigService],
    }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }, accountThrottler]),
    RedisModule,
    DropdownCacheModule,
    RequestContextModule,
    DatabaseModule,
    MailModule,
    SmsModule,
    NotificationModule,
    AuthModule,
    OrganizationModule,
    OrganizationalProfileModule,
    RolesPermissionsModule,
    OrganizationRolesPermissionModule,
    PolicyBuilderModule,
    SupportModule,
    InvitationCronModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    TenantSearchPathService,
    {
      provide: APP_GUARD,
      useClass: UserThrottlerGuard,
    },
    // Activity trail (role changes, user changes, exports). Logs only; changes nothing.
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditTrailInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  // The order matters: cookies first, then the request context, then the tenant schema.
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(cookieParser()).forRoutes('*');
    consumer.apply(OrgContextMiddleware).forRoutes('*');
    consumer.apply(SetSchemaMiddleware).forRoutes('*');
  }
}
