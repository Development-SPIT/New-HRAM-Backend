import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { CreateNotificationDto } from '../dtos/notificaiton.dto';
import { InAppNotifications } from '../public_schema_entity/in_app_notifications.entity';

/** In-app (bell) notifications. */
@Injectable()
export class InAppNotificationService {
  constructor(
    @InjectRepository(InAppNotifications)
    private readonly inRepo: Repository<InAppNotifications>,
  ) {}

  // Create an in-app notification (called by Billing)

  async createNotification(dto: CreateNotificationDto, organizationId: number) {

    const notification = this.inRepo.create({
      recipient_type: dto.recipient_type,
      recipient_id: String(dto.recipient_id),
      event_id: dto.event_id,
      template_version_id: dto.template_version_id,
      title: dto.title,
      message: dto.message,
      data: dto.data,
      is_read: false,
      organization_id: organizationId,
      created_at: new Date(),
      redirect_key: dto.redirect_key,
      redirect_params: dto.redirect_params,
    });


    const saved = await this.inRepo.save(notification);


    return saved;
  }

  // Get all notifications for a recipient inside an organization
  async getNotifications(recipientId: string, organizationId: number) {
    const notifications = await this.inRepo.find({
      where: {
        recipient_id: recipientId,
        organization_id: organizationId,
        is_deleted: false,
      },
      order: { created_at: 'DESC' },
    });

    return { data: notifications };
  }

  // Get unread notification count for a recipient
  async getUnreadCount(recipientId: string, organizationId: number) {
    const count = await this.inRepo.count({
      where: {
        recipient_id: recipientId,
        organization_id: organizationId,
        is_read: false,
        is_deleted: false,
      },
    });

    return { data: { count } };
  }

  // Optional: mark a notification as read
  async markAsRead(
    organizationId: number,
    ids?: number | number[],
    recipientId?: string,
  ) {
    const where: any = {
      organization_id: organizationId,
      is_read: false,
      is_deleted: false,
    };
    if (recipientId) where.recipient_id = recipientId;

    // 👉 single or multiple
    if (ids) {
      where.notification_id = Array.isArray(ids) ? In(ids) : ids;
    }

    const result = await this.inRepo.update(where, {
      is_read: true,
    });

    return result.affected || 0;
  }

  async clearNotifications(
    organizationId: number,
    id?: number,
    recipientId?: string,
  ) {
    const where: any = {
      organization_id: organizationId,
      is_deleted: false,
    };
    if (recipientId) where.recipient_id = recipientId;

    if (id) {
      where.notification_id = id;
    }

    const result = await this.inRepo.update(where, {
      is_deleted: true,
    });

    return {
      success: true,
      affected: result.affected || 0,
    };
  }
}
