import { Controller, Post, Body, Get, Query, UseInterceptors, UseGuards, UploadedFile } from "@nestjs/common";
import { FileInterceptor } from '@nestjs/platform-express';
import {
  TenantFileInterceptor,
  tempDiskStorage,
} from 'src/common/upload/tenant-file.interceptor';
import { SupportService } from "./support.service";
import { CreateSupportTicketDto } from "./dto/create-support-ticket.dto";
import { CreateSupportMessageDto } from "./dto/create-support-message.dto";
;import { Req } from "@nestjs/common";
import { Request } from "express";
import { ApiKeyGuard } from 'src/auth/api-key.guard';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { Public } from 'src/auth/public.decorator';
import { InternalApiKeyGuard } from 'src/auth/internal-api-key.guard';
import { SupportTicketStatus } from "./entities/support-ticket.entity";
import { PermissionGuard } from 'src/auth/permission.guard';
import { RequirePermission } from 'src/auth/require-permission.decorator';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';

// Same limit as the other upload routes; the ticket form only offers PDF and images.
const SUPPORT_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;

@Controller("support")
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Post("support-tickets")
@UseGuards(ApiKeyGuard, JwtAuthGuard, PermissionGuard)
@RequirePermission('Help & Support', 'ADD', 'Support Tickets')
@UseInterceptors(
  // Multer parks the file in a temporary folder; TenantFileInterceptor then
  // checks it and moves it to uploads/<orgId>/documents|images/.
  FileInterceptor('attachment', {
    storage: tempDiskStorage(),
    limits: { fileSize: SUPPORT_ATTACHMENT_MAX_BYTES },
  }),
  TenantFileInterceptor({
    prefix: 'attachment',
    allowedExtensions: ['pdf', 'png', 'jpg', 'webp', 'gif'],
    noLeadingSlash: true, // stored as `uploads/<orgId>/...`: the email link and ticket dialog add their own "/"
    maxBytes: SUPPORT_ATTACHMENT_MAX_BYTES,
  }),
)
async createTicket(
  @Req() req: Request,
  @Body() dto: CreateSupportTicketDto,
  @UploadedFile() attachment?: Express.Multer.File, // ✅ single file
) {
  // Map the uploaded file path
  const attachmentPath = (attachment as any)?.storedPath || null;

  return this.supportService.createTicket(dto, req.cookies.system_user_id, attachmentPath);
}

  @Post('send-messages')
  @UseGuards(ApiKeyGuard, JwtAuthGuard, PermissionGuard)
  @RequirePermission('Help & Support', 'ADD', 'Send Message')
  async sendMessage(@Body() dto: CreateSupportMessageDto) {
    return this.supportService.sendMessage(dto);
  }

@Get("tickets")
@UseGuards(ApiKeyGuard, JwtAuthGuard)
getTickets(
  @Req() req: Request,
  @Query("status") status?: string,
  @Query("period") period?: string,
  @Query("page") page = 1,
  @Query("limit") limit = 5,
) {
  const systemUserId = req.cookies.system_user_id; // encrypted userId from cookies
  return this.supportService.getTickets({
    status,
    period,
    page: Number(page),
    limit: Number(limit),
    systemUserId,
  });
}


// support.controller.ts
@Get('get-single-ticket')
@UseGuards(ApiKeyGuard, JwtAuthGuard)
async getSingleTicket(@Req() req: Request, @Query('ticket_id') ticketId: string) {
  if (!ticketId) {
    return {
      status: 400,
      message: 'ticket_id is required',
      data: null,
    };
  }

  // Convert string query param to number
  const id = Number(ticketId);
  if (isNaN(id)) {
    return {
      status: 400,
      message: 'ticket_id must be a number',
      data: null,
    };
  }

  return this.supportService.getSingleTicket(id, req.cookies.system_user_id);
}

// Server-to-server from Billing: internal API key, no user session.
@Public()
@UseGuards(InternalApiKeyGuard)
@Post("sync-ticket-status")
async syncTicketStatus(
  @Body() body: { ticketId: string; status: string; orgId: number }
) {

  try {
    await this.supportService.updateTicketStatusInOrgSchema(
      body.ticketId,
      body.status as SupportTicketStatus,
      body.orgId
    );

    return { success: true, message: "Status updated in org schema" };
  } catch (err) {
    console.error("🔴 [HRMS] Ticket status sync failed:", err.message);
    return { success: false, message: safeErrorMessage(err) };
  }
}
}
