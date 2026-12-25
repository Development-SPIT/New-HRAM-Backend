// src/common/notification.helper.ts

import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { buildInternalHeaders } from 'src/auth/internal-hmac';
import axios, { AxiosInstance } from 'axios';
import { decrypt } from 'src/common/encryption_decryption/crypto-utils';
import { HRMS_PRODUCT_ID, isBillingReadyForHrms } from '../config/billing-product';
import { RequestContextService } from '../context/request-context.service';
import { AccountTypesEnum } from './notification.enums';
/* ============================================================
   TYPES
============================================================ */

export interface NotificationRecipient {
  recipient_type: 'user' | 'staff';
  recipient_id?: string;
  recipient_contact?: string;
  recipient_whatsapp_number?: string;
  recipient_email?: string;
  language_code?: string;
}

export interface NotificationTriggerEvent {
  event_id: number;
  recipients: NotificationRecipient[];
  payload: Record<string, any> | Array<Record<string, any>>;
  meta?: {
    trace_id?: string;
    source?: string;
    product_id?: number;
  };
}

/* ============================================================
   SERVICE
============================================================ */

@Injectable()
export class NotificationHelper {
  private readonly logger = new Logger(NotificationHelper.name);
  private readonly billingApi: AxiosInstance;

  constructor(private readonly requestContext: RequestContextService) {
    const baseURL = process.env.BILLING_API_URL;

    if (!baseURL) {
      throw new Error(
        'BILLING_API_URL is not defined in environment variables',
      );
    }

    this.billingApi = axios.create({
      baseURL,
      timeout: 10000,
      headers: {
        'Content-Type': 'application/json',
        // Billing's server-to-server routes are protected by the internal API key.
        'X-API-KEY': process.env.BILLING_INTERNAL_API_KEY,
      },
    });
    this.billingApi.interceptors.request.use((config) => {
      const signed = buildInternalHeaders(
        config.method || 'POST',
        config.url || '',
        config.data,
      );
      Object.assign(config.headers, signed);
      return config;
    });
  }

  private accountTypeContextMap: Record<AccountTypesEnum, string> = {
    [AccountTypesEnum.User]: 'updatedUser',
    [AccountTypesEnum.RoleCreation]: 'role',
    [AccountTypesEnum.SubscriptionExpiry]: 'subscription',
    [AccountTypesEnum.BranchCreation]: 'branch',
    [AccountTypesEnum.DepartmentCreation]: 'department',
    [AccountTypesEnum.AssetStockSerialCreation]: 'assetStockSerial',
    [AccountTypesEnum.SupportTicketsCreation]: 'support',
  };

  /* ============================================================
     MAIN FLOW:
     1️⃣ Get Notification Config
     2️⃣ Trigger Notification
  ============================================================ */

  async sendNotificationByEvent(
    eventId: number,
    recipients: NotificationRecipient[],
    payloadData: Record<string, any> | Array<Record<string, any>>,
    meta?: {
      trace_id?: string;
      source?: string;
      organization_id?: string | number;
    },
  ) {
    try {
      this.logger.log(
        `🔍 Fetching notification config for event_id: ${eventId}`,
      );
      const encryptedOrg = this.requestContext.get('organization_id') as string;

      let orgId;

      if (encryptedOrg) {
        orgId = decrypt(encryptedOrg);
      }

      this.logger.log(`Decrypted Organization ID: ${orgId}`);

      /* ----------------------------------------------------------
         STEP 1: Get Notifications By Event
      ---------------------------------------------------------- */
      const configResponse = await this.billingApi.get(
        `/notification-events/get-notifications-by-event`,
        {
          params: { event_id: eventId },
        },
      );
      if (!configResponse.data?.success) {
        throw new HttpException(
          configResponse.data?.message ||
            'Failed to fetch notification configuration',
          HttpStatus.BAD_REQUEST,
        );
      }

      const notifications = configResponse.data?.data?.notifications || {};

      if (!notifications || Object.keys(notifications).length === 0) {
        this.logger.warn(
          `⚠️ No active notifications configured for event_id: ${eventId}`,
        );

        return {
          success: false,
          message: 'No active notifications configured for this event',
        };
      }

      this.logger.log(
        `✅ Notification config found. Triggering event_id: ${eventId}`,
      );

      /* ----------------------------------------------------------
         STEP 2: Trigger Notification
      ---------------------------------------------------------- */
      const triggerPayload: NotificationTriggerEvent = {
        event_id: eventId,
        recipients,
        payload: payloadData,
        meta: {
          source: 'hrms-backend',
          organization_id: orgId,
          ...meta,
          product_id: HRMS_PRODUCT_ID,
        },
      };

      const triggerResponse = await this.billingApi.post(
        `/notification-events/trigger-notification`,
        triggerPayload,
      );
      this.logger.log(`📥 Billing Response Status: ${triggerResponse.status}`);

      if (!triggerResponse.data?.success) {
        throw new HttpException(
          triggerResponse.data?.message || 'Failed to trigger notification',
          HttpStatus.BAD_REQUEST,
        );
      }

      this.logger.log(
        `🚀 Notification triggered successfully for event_id: ${eventId}`,
      );

      return triggerResponse.data;
    } catch (err: any) {
      this.logger.error(
        '❌ sendNotificationByEvent failed',
        err.response?.data || err.message,
      );
      this.logger.error('❌ sendNotificationByEvent failed');

      if (err.response) {
        this.logger.error(`Status: ${err.response.status}`);
        this.logger.error(`Data: ${JSON.stringify(err.response.data)}`);
      } else if (err.request) {
        this.logger.error('No response received from billing service');
      } else {
        this.logger.error(`Error: ${err.message}`);
      }

      throw new HttpException(
        err.response?.data?.message || 'Notification process failed',
        err.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  ///*=================== Get variable dynamically and used under the payload ======================*//
  async getTemplateVariables(eventId: number): Promise<any[]> {
    const configResponse = await this.billingApi.get(
      `/notification-events/get-notifications-by-event-for-asset`,
      {
        params: { event_id: eventId },
      },
    );

    if (!configResponse.data?.success) {
      throw new HttpException(
        configResponse.data?.message || 'Failed to fetch notification config',
        HttpStatus.BAD_REQUEST,
      );
    }

    const notifications = configResponse.data?.data?.notifications || {};

    const variables: any[] = [];

    for (const channel in notifications) {
      const templates = notifications[channel];

      for (const templateVersion of templates) {
        if (templateVersion.template_variables) {
          variables.push(templateVersion.template_variables);
        }
      }
    }

    return variables;
  }

  private getValueByPath(obj: any, path: string): any {
    return path.split('.').reduce((o, key) => o?.[key], obj);
  }
  public buildDynamicPayload(
    templateVariablesArray: any[],
    sourceData: Record<string, any>,
  ) {
    const payload: Record<string, any> = {};

    for (const templateVariables of templateVariablesArray) {
      if (!templateVariables) continue;

      for (const key of Object.keys(templateVariables)) {
        const mapping = templateVariables[key];

        if (!mapping?.account_type || !mapping?.label) continue;

        const accountType = mapping.account_type as AccountTypesEnum;
        const label = mapping.label;

        // 🔥 Get actual context root (asset, updatedUser, etc.)
        const contextRoot = this.accountTypeContextMap[accountType];

        if (!contextRoot) {
          this.logger.warn(
            `No context mapping found for account_type: ${accountType}`,
          );
          continue;
        }

        // 🔥 Support optional path (future proof)
        let value: any;

        if (mapping.path) {
          value = this.getValueByPath(sourceData, mapping.path);
        } else {
          value = sourceData?.[contextRoot]?.[label];
        }

        if (!payload[accountType]) {
          payload[accountType] = {};
        }

        payload[accountType][label] = value ?? '';
      }
    }

    return payload;
  }

  async triggerEventNotification(options: {
    eventId: number;
    contextData: Record<string, any>;
    recipients: NotificationRecipient[];
    meta?: {
      trace_id?: string;
      source?: string;
    };
  }) {
    const { eventId, contextData, recipients, meta } = options;

    if (!isBillingReadyForHrms()) {
      this.logger.warn(
        `Notification ${eventId} not sent: BILLING_HRMS_ENABLED is not true.`,
      );
      throw new HttpException(
        'Notifications are not enabled for HRMS yet.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }



    // 1️⃣ Get template variables
    const templateVariables = await this.getTemplateVariables(eventId);
    // 2️⃣ Build dynamic payload
    const payloadData = this.buildDynamicPayload(
      templateVariables,
      contextData,
    );

    // 3️⃣ Send notification
    return this.sendNotificationByEvent(eventId, recipients, payloadData, meta);
  }
}
