import { Injectable, InternalServerErrorException } from '@nestjs/common';
import axios from 'axios';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SmsConfig } from 'src/organizational-profile/public_schema_entity/sms-config.entity';

@Injectable()
export class SmsService {
  constructor(
    @InjectRepository(SmsConfig)
    private smsConfigRepo: Repository<SmsConfig>,
  ) {}

  async getActiveConfig(): Promise<SmsConfig> {
    const config = await this.smsConfigRepo.findOne({
      where: { is_active: true },
      order: { created_at: 'DESC' }
    });

    if (!config) {
      throw new InternalServerErrorException('SMS configuration not found');
    }

    return config;
  }

  async sendOtp(mobile: string, otp: string, name: string = 'User') {
    const config = await this.getActiveConfig();

    try {
      const text = `Dear ${name}, Your OTP for login is ${otp}. please do not share with anyone. _${config.sender_id}`;
      const url =
        `${config.base_url}?apikey=${config.api_key}` +
        `&type=${config.sms_type}` +
        `&text=${encodeURIComponent(text)}` +
        `&to=91${mobile}` +
        `&sender=${config.sender_id}`;

      const response = await axios.get(url);

      return { success: true, data: response.data };
    } catch (error) {
      console.error('SMS Error:', error.response?.data || error.message);
      throw new InternalServerErrorException('Failed to send SMS');
    }
  }
}
