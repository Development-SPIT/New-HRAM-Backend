import axios from 'axios';
import { HttpException, HttpStatus } from '@nestjs/common';

export class BillingUtil {
  /**
   * Generic POST call to Billing service
   * Supports optional headers and timeout
   */
  static async post<T = any>(
    endpoint: string,
    payload: any,
    options?: { headers?: Record<string, string>; timeout?: number },
  ): Promise<T> {
    try {
      const url = `${process.env.BILLING_API_URL}${endpoint}`;

      // Default headers
      const defaultHeaders = {
        'Content-Type': 'application/json',
        // Uncomment if you ever need internal auth
        // 'X-Internal-API-Key': process.env.INTERNAL_API_KEY,
      };

      const config = {
        headers: { ...defaultHeaders, ...(options?.headers || {}) },
        timeout: options?.timeout || 10000,
      };


      const response = await axios.post(url, payload, config);

      if (!response.data?.success) {
        throw new HttpException(
          response.data?.message || 'Billing API returned failure',
          HttpStatus.BAD_REQUEST,
        );
      }


      return response.data.data;
    } catch (error) {
      console.error(
        '❌ Billing API Error:',
        error.response?.data || error.message,
      );

      throw new HttpException(
        error.response?.data?.message || 'Billing service unavailable',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
