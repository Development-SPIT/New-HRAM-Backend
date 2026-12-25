import { HRMS_PRODUCT_ID } from 'src/common/config/billing-product';
import axios from 'axios';
import { buildInternalHeaders } from 'src/auth/internal-hmac';
import { HttpException, HttpStatus } from '@nestjs/common';

export class RestrictionUtil {
  /**
   * Step 1: Fetch restriction from HRMS DB
   * Step 2: Get billing_org_id from HRMS DB response
   * Step 3: Call Billing service using billing_org_id
   */
  static async checkRestrictionAndLimitation(orgId: number, featureId: number) {
    try {
      // 1️⃣ Call the HRMS API first
      const hrmsApiUrl = `${process.env.HRMS_API_URL}/organization/check-asset-restriction-by-feature`;

      const hrmsResponse = await axios.post(
        hrmsApiUrl,
        { orgId, featureId },
        {
          headers: buildInternalHeaders(
            'POST',
            '/organization/check-asset-restriction-by-feature',
            { orgId, featureId },
          ),
        },
      );
      // console.log("hrmsResponse:",hrmsResponse);
      if (!hrmsResponse.data.success) {
        throw new HttpException(
          hrmsResponse.data.message || 'HRMS restriction check failed',
          HttpStatus.BAD_REQUEST,
        );
      }

      const hrmsData = hrmsResponse.data.data;
      const billingOrgId = hrmsData.billing_org_id ?? hrmsData.billingOrgId;

      if (!billingOrgId) {
        throw new HttpException(
          'billing_org_id or(billingOrgId) missing in HRMS response',
          HttpStatus.BAD_REQUEST,
        );
      }

      //   const billingOrgId = hrmsData.billing_org_id;

      // 2️⃣ Now call the Billing service using billingOrgId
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
      // console.log("billingResponse:", billingResponse);

      if (!billingResponse.data.success) {
        throw new HttpException(
          billingResponse.data.message || 'Billing restriction check failed',
          HttpStatus.BAD_REQUEST,
        );
      }

      const finalResponse = {
        assetRestriction: hrmsData,
        billingRestriction: billingResponse.data.data,
      };

      // 3️⃣ Combine both responses if needed
      return {
        assetRestriction: hrmsData,
        billingRestriction: billingResponse.data.data,
      };
    } catch (error) {
      console.error('❌ Restriction check failed:', error.response?.data || error.message);
      throw new HttpException(
        error.response?.data?.message || 'Failed to check restriction and limitation',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }



















}
