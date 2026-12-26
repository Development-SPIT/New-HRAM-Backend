import { HRMS_PRODUCT_ID } from 'src/common/config/billing-product';
import { HttpException, HttpStatus } from '@nestjs/common';
import axios from 'axios';
import { buildInternalHeaders } from 'src/auth/internal-hmac';

export class RestrictionUIUtil {
  static async checkRestrictionForUI(orgId: number, featureId: number) {
    try {
      // ============================
      // 1. HRMS Restriction
      // ============================
      const hrmsApiUrl = `${process.env.HRMS_API_URL}/organization/check-asset-restriction-by-feature`;

      const hrmsResponse = await axios.post(
        hrmsApiUrl,
        {
          orgId,
          featureId,
        },
        {
          headers: buildInternalHeaders(
            'POST',
            '/organization/check-asset-restriction-by-feature',
            { orgId, featureId },
          ),
        },
      );

      if (!hrmsResponse.data.success) {
        throw new HttpException(
          hrmsResponse.data.message || 'HRMS restriction check failed',
          HttpStatus.BAD_REQUEST,
        );
      }

      const hrmsRestriction = hrmsResponse.data.data;

      const billingOrgId =
        hrmsRestriction.billing_org_id ?? hrmsRestriction.billingOrgId;

      if (!billingOrgId) {
        throw new HttpException(
          'Billing organization id not found',
          HttpStatus.BAD_REQUEST,
        );
      }

      // ============================
      // Calculate HRMS Limit
      // ============================

      const limitValue =
        hrmsRestriction.overrideValue ?? hrmsRestriction.defaultValue;

      const currentUsage = Number(hrmsRestriction.currentUsage ?? 0);

      let hrmsLimitReached = false;

      if (
        limitValue !== null &&
        limitValue !== undefined &&
        String(limitValue).toLowerCase() !== 'unlimited'
      ) {
        hrmsLimitReached = currentUsage >= Number(limitValue);
      }

      // ============================
      // 2. Billing Restriction
      // ============================
      const billingApiUrl = `${process.env.BILLING_API_URL}/organizational-profile/check-restriction-by-feature`;

      const billingResponse = await axios.post(
        billingApiUrl,
        {
          orgId: billingOrgId,
          featureId,
          productId: HRMS_PRODUCT_ID,
        },
        {
          headers: buildInternalHeaders(
            'POST',
            '/organizational-profile/check-restriction-by-feature',
            { orgId: billingOrgId, featureId, productId: HRMS_PRODUCT_ID },
          ),
        },
      );

      if (!billingResponse.data.success) {
        throw new HttpException(
          billingResponse.data.message || 'Billing restriction check failed',
          HttpStatus.BAD_REQUEST,
        );
      }

      const billingRestriction = billingResponse.data.data;

      // ============================
      // Final Allowed
      // ============================

      const allowed =
        !hrmsLimitReached && billingRestriction.limit_reached === false;

      return {
        allowed,
        hrmsRestriction: {
          ...hrmsRestriction,
          limitReached: hrmsLimitReached,
        },
        billingRestriction,
      };
    } catch (error) {
      console.error(
        'Restriction UI Error:',
        error.response?.data || error.message,
      );

      throw new HttpException(
        error.response?.data?.message || 'Restriction check failed',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
