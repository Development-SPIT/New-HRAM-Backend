import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import {
  InviteStatus,
  RegisterUserLogin,
} from 'src/organization_register/entities/register-user-login.entity';
import { LessThan, Repository } from 'typeorm';
import { RedisService } from '../redis/redis.service';

/** Marks invitations that were not accepted in time as expired. */
@Injectable()
export class InvitationCronService {
  private readonly logger = new Logger(InvitationCronService.name);
  private invitationCronRunning = false;

  constructor(
    private readonly redisService: RedisService,

    @InjectRepository(RegisterUserLogin)
    private readonly registerUserLoginRepository: Repository<RegisterUserLogin>,
  ) {}

  @Cron(CronExpression.EVERY_5_HOURS)
  async handleExpiredInvitations() {
    if (this.invitationCronRunning) {
      this.logger.warn('Invitation cron already running. Skipping.');
      return;
    }

    this.invitationCronRunning = true;

    try {
      const result = await this.registerUserLoginRepository.update(
        {
          invite_status: InviteStatus.INVITED,
          invite_expires_at: LessThan(new Date()),
        },
        {
          invite_status: InviteStatus.EXPIRED,
        },
      );

      this.logger.log(
        `Marked ${result.affected || 0} invitation(s) as EXPIRED`,
      );

      if (result.affected) {
        await this.redisService.delByPatternInAllTenants('organization-users:*');
      }
    } catch (error) {
      this.logger.error('Invitation cron failed', error);
    } finally {
      this.invitationCronRunning = false;
    }
  }
}
