import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { MailConfigService } from 'src/common/mail/mail-config.service';
import { MailService } from 'src/common/mail/mail.service';
import { EmailTemplate, renderEmail } from 'src/common/mail/render-email';
import { NotificationHelper, NotificationRecipient } from 'src/common/notifications/notifications.helper';
import { RegisterOrganization } from 'src/organization_register/entities/register-organization.entity';
import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';
import { OrganizationService } from 'src/organization_register/organization.service';
import { User } from 'src/organizational-profile/entity/organizational-user.entity';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { decrypt } from '../common/encryption_decryption/crypto-utils'; // Import encryption utility
import { CreateSupportMessageDto } from "./dto/create-support-message.dto";
import { CreateSupportTicketDto } from "./dto/create-support-ticket.dto";
import { SupportTicket, SupportTicketStatus } from './entities/support-ticket.entity';
import { BillingUtil } from './utils/billing.utils';
import { HRMS_PRODUCT_ID } from 'src/common/config/billing-product';
import { buildInternalHeaders } from 'src/auth/internal-hmac';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
@Injectable()
export class SupportService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,

    private readonly mailService: MailService,

    private readonly mailConfigService: MailConfigService,

    private readonly notificationHelper: NotificationHelper,

    @InjectRepository(SupportTicket)
    private readonly ticketRepo: Repository<SupportTicket>,

    @InjectRepository(RegisterUserLogin)
    private readonly registerUserLoginRepo: Repository<RegisterUserLogin>,

  ) { }

  async getUserByPublicID(public_user_id: number): Promise<number> {
    const userExists = await this.dataSource
      .getRepository(User)
      .findOne({ where: { register_user_login_id: public_user_id } });
    if (!userExists) {
      throw new HttpException(
        { status: HttpStatus.BAD_REQUEST, message: 'Invalid user ID' },
        HttpStatus.BAD_REQUEST,
      );
    } else {
      return userExists.user_id;
    }
  }

  async generateSupportTicketId(manager: EntityManager): Promise<string> {
  const year = new Date().getFullYear();

  const lastTicket = await manager
    .createQueryBuilder(SupportTicket, "t")
    .setLock("pessimistic_write") // 🔥 IMPORTANT
    .where("t.support_ticket_id LIKE :pattern", {
      pattern: `TKT-${year}-%`,
    })
    .orderBy("t.ticket_id", "DESC")
    .getOne();

  let nextNumber = 1;

  if (lastTicket?.supportTicketId) {
    const lastNum = Number(lastTicket.supportTicketId.split("-")[2]);
    nextNumber = lastNum + 1;
  }

  return `TKT-${year}-${String(nextNumber).padStart(3, "0")}`;
}



async createTicket(
  dto: CreateSupportTicketDto,
  encryptedUserId: string,
  attachmentPath: string | null = null,
) {
  try {
    const decryptedUserId = decrypt(encryptedUserId.toString());
    const orgUserId = await this.getUserByPublicID(Number(decryptedUserId));

    const user = await this.dataSource.getRepository(User).findOne({
      where: { user_id: orgUserId, is_deleted: 0 },
      relations: ["userLogintable"],
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    // NA-3902: missing, non-text or over-long values are the caller's mistake
    // (400). The limits are the column sizes of support_tickets.
    const fields: [keyof CreateSupportTicketDto, string, number?][] = [
      ['subject', 'Subject', 255],
      ['category', 'Category', 100],
      ['priority', 'Priority', 50],
      ['description', 'Description'],
    ];
    for (const [key, label, max] of fields) {
      const value: unknown = dto?.[key];
      if (typeof value !== 'string' || !value.trim()) {
        throw new BadRequestException(`${label} is required`);
      }
      if (max && value.length > max) {
        throw new BadRequestException(
          `${label} must be at most ${max} characters`,
        );
      }
    }

    const fullName = `${user.first_name} ${user.last_name}`;
    const userEmail = user.users_business_email;

    // ✅ TRANSACTION START
    const savedTicket = await this.dataSource.transaction(async (manager) => {

      // 🔥 FIX: pass manager
      const supportTicketId = await this.generateSupportTicketId(manager);

      return await manager.save(SupportTicket, {
        supportTicketId,
        name: fullName,
        email: userEmail,
        subject: dto.subject,
        category: dto.category,
        priority: dto.priority,
        description: dto.description,
        status: SupportTicketStatus.OPEN,
        is_active: 1,
        is_deleted: 0,
        attachments: attachmentPath ? [attachmentPath] : [],
        userId: user.user_id,
      });
    });


    // ======================
    // Fire-and-forget notification
    // ======================
    void this.sendSupportTicketNotificationAsync({
      savedTicket,
      user,
      dto,
      fullName,
      userEmail,
    });

    // 🔁 Billing Sync (unchanged)
    try {
      const billingOrgId = user.userLogintable?.org_billing_id;

      if (billingOrgId) {
        const ticketPayload = {
          orgId: billingOrgId,
          supportTicketId: savedTicket.supportTicketId,
          userName: fullName,
          email: userEmail,
          subject: dto.subject,
          category: dto.category,
          priority: dto.priority,
          description: dto.description,
          userId: user.user_id,
          attachments: attachmentPath ? [attachmentPath] : [],
          productId: HRMS_PRODUCT_ID,
        };
        await BillingUtil.post(
          '/organizational-profile/create-ticket',
          ticketPayload,
          {
            headers: buildInternalHeaders(
              'POST',
              '/organizational-profile/create-ticket',
              ticketPayload,
            ),
          },
        );
      }
    } catch (billingError) {
      console.error("⚠️ Billing sync failed:", billingError);
    }

    return {
      success: true,
      message: "Support ticket created successfully",
      ticketId: savedTicket.ticketId,
    };

  } catch (error) {
    console.error("Support Ticket Error:", error);
    // NA-3902: keep 400 / 404 as they are; only unexpected errors become 500
    if (error instanceof HttpException) throw error;
    throw new InternalServerErrorException("Failed to submit support ticket");
  }
}


// ======================
// Support Ticket Notification
// ======================
private async sendSupportTicketNotificationAsync(payload: {
  savedTicket: SupportTicket;
  user: User;
  dto: CreateSupportTicketDto;
  fullName: string;
  userEmail: string;
}) {
  try {
    const SUPPORT_TICKET_EVENT_ID = 22;

    const formatDate = () => {
      const d = new Date();

      return `${String(d.getDate()).padStart(2, '0')}-${String(
        d.getMonth() + 1,
      ).padStart(2, '0')}-${d.getFullYear()}`;
    };
const attachmentPath = payload.savedTicket.attachments?.[0];

const attachmentUrl = attachmentPath
  ? `${process.env.HRMS_API_URL}/${attachmentPath.replace(/\\/g, '/')}`
  : null;
    const contextData = {
      support: {
        ticket_id: payload.savedTicket.ticketId,
        support_ticket_id: payload.savedTicket.supportTicketId,
        name: payload.fullName,
        email: payload.userEmail,
        subject: payload.dto.subject,
        category: payload.dto.category,
        priority: payload.dto.priority,
        description: payload.dto.description,
        status: payload.savedTicket.status,
        created_at: formatDate(),
        attachment: attachmentUrl,
        attachment_url: attachmentUrl,
        attachments: attachmentUrl ? [attachmentUrl] : [],
      },
      updatedUser: {
        first_name: payload.user.first_name,
        last_name: payload.user.last_name,
      },
    };

    const recipients: NotificationRecipient[] = [];

    if (payload.user?.users_business_email) {
      recipients.push({
        recipient_type: 'user',
        recipient_id: String(payload.user.user_id),
        recipient_email: payload.user.users_business_email,
      });
    }

    recipients.push({
      recipient_type: 'user',
      recipient_email:
        process.env.SUPPORT_EMAIL || 'support@norbikasset.com',
    });

    await this.notificationHelper.triggerEventNotification({
      eventId: SUPPORT_TICKET_EVENT_ID,
      contextData,
      recipients,
      meta: {
        trace_id: payload.savedTicket.supportTicketId,
      },
    });
  } catch (error) {
    console.error(
      'Support ticket notification failed:',
      error,
    );
  }
}



async sendMessage(dto: CreateSupportMessageDto) {
  try {
    // ======================
    // Fire-and-forget email
    // ======================
    void this.sendSupportMessageAsync(dto);

    return {
      success: true,
      message: "Message sent successfully",
    };
  } catch (error) {
    console.error(error);
    throw new InternalServerErrorException(
      "Failed to send message",
    );
  }
}


// ======================
// Support Message Email
// ======================
private async sendSupportMessageAsync(
  dto: CreateSupportMessageDto,
) {

  try {
    await this.mailService.sendEmail(
      dto.email,
      `Support Message Received – ${dto.subject}`,
      await renderEmail(
        EmailTemplate.SUPPORT_MESSAGE,
        dto,
        this.mailConfigService,
      ),
    );

    await this.mailService.sendEmail(
      process.env.SUPPORT_EMAIL ||
        "support@norbikasset.com",
      `New Support Message – ${dto.subject}`,
      await renderEmail(
        EmailTemplate.SUPPORT_MESSAGE,
        dto,
        this.mailConfigService,
      ),
    );
  } catch (error) {
    console.error(
      "Support message email failed:",
      error,
    );
  }
}

  async getTickets({ status, period, page, limit, systemUserId }) {
    const decryptedUserId = decrypt(systemUserId.toString());
    const orgUserId = await this.getUserByPublicID(Number(decryptedUserId));

    const qb = this.ticketRepo.createQueryBuilder("t")
      .where("t.is_deleted = 0")
      .andWhere("t.user_id = :userId", { userId: orgUserId }); // ✅ only the logged-in user's tickets

    // Status filter
    if (status) {
      qb.andWhere("t.status = :status", { status });
    }

    // Date filter
    if (period) {
      const today = new Date();
      let from: Date;

      switch (period) {
        case "today":
          from = new Date(today.setHours(0, 0, 0, 0));
          break;
        case "yesterday":
          from = new Date();
          from.setDate(from.getDate() - 1);
          from.setHours(0, 0, 0, 0);
          today.setDate(today.getDate() - 1);
          today.setHours(23, 59, 59, 999);
          break;
        case "last7days":
          from = new Date();
          from.setDate(from.getDate() - 7);
          break;
        case "thisweek":
          from = new Date();
          from.setDate(from.getDate() - from.getDay() + 1);
          break;
        case "thismonth":
          from = new Date(today.getFullYear(), today.getMonth(), 1);
          break;
      }

      if (from) {
        qb.andWhere("t.created_at BETWEEN :from AND :to", {
          from,
          to: new Date(),
        });
      }
    }

    const [data, total] = await qb
      .orderBy("t.created_at", "DESC")
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { data, total, page, limit };
  }


  // support.service.ts
  async getSingleTicket(ticketId: number, systemUserId: string): Promise<any> {
    try {
      const decryptedUserId = decrypt(systemUserId.toString());
      const orgUserId = await this.getUserByPublicID(Number(decryptedUserId));
      const ticket = await this.ticketRepo
        .createQueryBuilder('t')
        .where('t.is_deleted = :deleted', { deleted: 0 })
        .andWhere('t.ticket_id = :ticketId', { ticketId })
        .andWhere('t.user_id = :userId', { userId: orgUserId })
        .getOne();

      if (!ticket) {
        return {
          status: 404,
          message: `No ticket found for ID ${ticketId}`,
          data: null,
        };
      }

      return {
        status: 200,
        message: 'Ticket fetched successfully',
        data: ticket,
      };
    } catch (error) {
      console.error('Error fetching ticket:', error);
      return {
        status: 500,
        message: 'An error occurred while fetching the ticket',
        error: safeErrorMessage(error),
        data: null,
      };
    }
  }

  async updateTicketStatusInOrgSchema(
  supportTicketId: string,
  status: SupportTicketStatus,
  billingOrgId: number
) {

  /**
   *  Resolve schema via repository
   */
  const userLogin = await this.registerUserLoginRepo.findOne({
    where: {
      org_billing_id: billingOrgId,
      is_deleted: 0,
    },
    relations: ["organization"],
  });

  if (!userLogin?.organization) {
    throw new Error(
      `Organization not found for billingOrgId ${billingOrgId}`
    );
  }

  // IMPORTANT: add org_ prefix
  const schema = `org_${userLogin.organization.organization_schema_name}`;

  try {
    /**
     *  Switch schema (quoted)
     */
    await this.dataSource.query(
      `SET search_path TO "${schema}", public`
    );

    /**
     *  Update ticket
     */
    const result = await this.ticketRepo.update(
      { supportTicketId }, // entity property ✔
      { status,
        updatedAt: new Date(),
       }
    );


    if (!result.affected) {
      throw new Error(
        `Ticket ${supportTicketId} not found in schema ${schema}`
      );
    }

  } finally {
    /**
     * ALWAYS reset schema
     */
    await this.dataSource.query(`SET search_path TO public`);
  }
}
}
