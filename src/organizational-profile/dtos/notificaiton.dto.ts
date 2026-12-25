import { Allow } from 'class-validator';

export class CreateNotificationDto {
  @Allow()
  recipient_type: string;
  @Allow()
  recipient_id: number;
  @Allow()
  event_id: number;
  @Allow()
  template_version_id: number;
  @Allow()
  title: string;
  @Allow()
  message: string;
  @Allow()
  data: any;
  @Allow()
  organization_id: number; 
  @Allow()
  redirect_key?: string;
  // Resolved values from billing ({ policy_id: 1, ... }); older rows hold the
  // param-name list (["policy_id", ...]).
  @Allow()
  redirect_params?: Record<string, any> | string[];
}