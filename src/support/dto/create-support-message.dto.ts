import { Allow } from 'class-validator';

export class CreateSupportMessageDto {
  @Allow()
  name: string;

  @Allow()
  email: string;

  @Allow()
  subject: string;

  @Allow()
  message: string;
}
