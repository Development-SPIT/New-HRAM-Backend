import axios from 'axios';
import { HttpException, HttpStatus } from '@nestjs/common';
import { buildInternalHeaders } from 'src/auth/internal-hmac';
import { HRMS_PRODUCT_ID, isBillingReadyForHrms } from '../config/billing-product';

export class UsageUtil {
  /**
   * 🔹 Updates the usage count for a specific feature in both portals:
   * - HRMS (`/organization/update-usage-count`)
   * - Billing Portal (`/organizational-profile/update-usage-count`)
   */
  static async updateUsageCountInBothPortals(
    orgId: number,
    featureId: number,
    currentValue: string,
  ) {
    try {

            let operation: 'set' | 'increment' | 'decrement' = 'set';
      let delta = 0;

      if (currentValue.startsWith('increment')) {
        operation = 'increment';
        const parts = currentValue.split(':');
        delta = parts[1] ? parseInt(parts[1], 10) || 1 : 1;
      } else if (currentValue.startsWith('decrement')) {
        operation = 'decrement';
        const parts = currentValue.split(':');
        delta = parts[1] ? parseInt(parts[1], 10) || 1 : 1;
      }
      // ✅ 1️⃣ Update usage count in HRMS DB
      const hrmsApiUrl = `${process.env.HRMS_API_URL}/organization/update-usage-count`;

      const hrmsResponse = await axios.post(
        hrmsApiUrl,
        {
          orgId,
          featureId,
          currentValue,
        },
        {
          headers: buildInternalHeaders(
            'POST',
            '/organization/update-usage-count',
            { orgId, featureId, currentValue },
          ),
        },
      );

      if (!hrmsResponse.data.success) {
        throw new HttpException(
          hrmsResponse.data.message || 'Failed to update usage count in HRMS DB',
          HttpStatus.BAD_REQUEST,
        );
      }

      const hrmsData = hrmsResponse.data.result || hrmsResponse.data.data;

      // ✅ 2️⃣ Fetch billing_org_id from HRMS DB (needed for Billing portal)
      const billingOrgId =
        hrmsData.billing_org_id ?? hrmsData.billingOrgId ?? hrmsResponse.data.billingOrgId;

      if (!billingOrgId) {
        throw new HttpException(
          'Missing billing_org_id in HRMS API response',
          HttpStatus.BAD_REQUEST,
        );
      }

      // An older Billing would overwrite the count of the customer's Asset plan.
      if (!isBillingReadyForHrms()) {
        return {
          success: true,
          message: 'Usage count updated in HRMS only',
        };
      }

      // ✅ 3️⃣ Update usage count in Billing DB
      const billingApiUrl = `${process.env.BILLING_API_URL}/organizational-profile/update-usage-count`;

      const billingResponse = await axios.post(
        billingApiUrl,
        {
          orgId: billingOrgId,
          featureId,
          currentValue,
          productId: HRMS_PRODUCT_ID,
        },
        {
          headers: buildInternalHeaders(
            'POST',
            '/organizational-profile/update-usage-count',
            {
              orgId: billingOrgId,
              featureId,
              currentValue,
              productId: HRMS_PRODUCT_ID,
            },
          ),
        },
      );

      if (!billingResponse.data.success) {
        throw new HttpException(
          billingResponse.data.message || 'Failed to update usage count in Billing DB',
          HttpStatus.BAD_REQUEST,
        );
      }


      // ✅ Return both responses for logging or audit
      return {
        success: true,
        message: 'Usage count updated successfully in both portals',
        assetResult: hrmsResponse.data.result,
        billingResult: billingResponse.data.result,
      };
    } catch (error) {
      console.error('❌ Usage count update failed:', error.response?.data || error.message);
      throw new HttpException(
        error.response?.data?.message || 'Failed to update usage count in both portals',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
