import { Allow } from 'class-validator';

export class ResendOtpDto {
  @Allow()
  userId: number;

  @Allow()
  required_for?: string;
}