import { Controller, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../../auth/api-key.guard';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';

@UseGuards(ApiKeyGuard, JwtAuthGuard)
@Controller('mail')
export class MailController {}
