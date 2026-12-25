import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../../auth/api-key.guard';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { SuperAdminGuard } from '../../auth/super-admin.guard';
import { InvitationCronService } from './cronjob.service';

// Manual system-job trigger: Super Admin only.
@UseGuards(ApiKeyGuard, JwtAuthGuard, SuperAdminGuard)
@Controller('cron')
export class InvitationCronController {
  constructor(private readonly invitationCronService: InvitationCronService) {}

  @Get('crone-expire-user')
  async handleExpiredInvitations() {
    await this.invitationCronService.handleExpiredInvitations();
    return {
      success: true,
      message: 'Invitation expiry job executed manually',
    };
  }
}
