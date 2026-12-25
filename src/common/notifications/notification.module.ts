import { Module } from '@nestjs/common';
import { RequestContextModule } from '../context/request-context.module';
import { NotificationHelper } from './notifications.helper';

@Module({
  imports: [RequestContextModule],
  providers: [NotificationHelper],
  exports: [NotificationHelper, RequestContextModule],
})
export class NotificationModule { }