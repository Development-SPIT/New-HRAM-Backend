import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SmsConfig } from 'src/organizational-profile/public_schema_entity/sms-config.entity';
import { SmsService } from './sms.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([SmsConfig])
  ],
  providers: [SmsService],
  exports: [SmsService]
})
export class SmsModule {}
