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

      const assetRestriction = hrmsResponse.data.data;

      const billingOrgId =
        assetRestriction.billing_org_id ?? assetRestriction.billingOrgId;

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
        assetRestriction.overrideValue ?? assetRestriction.defaultValue;

      const currentUsage = Number(assetRestriction.currentUsage ?? 0);

      let assetLimitReached = false;

      if (
        limitValue !== null &&
        limitValue !== undefined &&
        String(limitValue).toLowerCase() !== 'unlimited'
      ) {
        assetLimitReached = currentUsage >= Number(limitValue);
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
        !assetLimitReached && billingRestriction.limit_reached === false;

      return {
        allowed,
        assetRestriction: {
          ...assetRestriction,
          limitReached: assetLimitReached,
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
