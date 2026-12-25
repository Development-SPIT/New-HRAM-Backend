import { HRMS_PRODUCT_ID } from 'src/common/config/billing-product';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import axios from 'axios';
import { Repository } from 'typeorm';
import { buildInternalHeaders } from 'src/auth/internal-hmac';
import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';
import { AssetLimitation } from '../public_schema_entity/asset-limitation.entity';

/** Plan limits and subscription details read from Billing. */
@Injectable()
export class BillingRestrictionService {
  constructor(
    @InjectRepository(RegisterUserLogin)
    private readonly registerUser: Repository<RegisterUserLogin>,

    @InjectRepository(AssetLimitation)
    private readonly assetLimitRepo: Repository<AssetLimitation>,
  ) {}

  /**
   * Resolves the Billing organization ID from the HRMS DB for the authenticated tenant.
   */
  private async resolveBillingOrgId(orgId: number): Promise<number> {
    const limitation = await this.assetLimitRepo.findOne({
      where: { orgId, isDeleted: false },
      order: { limitationId: 'DESC' },
    });
    if (limitation?.billingOrgId) {
      return Number(limitation.billingOrgId);
    }

    const userRow = await this.registerUser.findOne({
      where: { organization_id: orgId },
      order: { user_id: 'ASC' },
    });
    if (userRow?.org_billing_id) {
      return Number(userRow.org_billing_id);
    }

    throw new HttpException(
      'Billing organization ID not found for this organization',
      HttpStatus.NOT_FOUND,
    );
  }

  /**
   * Proxies Billing's asset-org-limitations using session-derived tenant/user IDs.
   */
  async getBillingOrgLimitationsFromSession(orgId: number, userId: number) {
    const billingOrgId = await this.resolveBillingOrgId(orgId);
    const apiUrl = `${process.env.BILLING_API_URL}/organizational-profile/asset-org-limitations`;
    const response = await axios.post(
      apiUrl,
      { userId, orgId: billingOrgId, productId: HRMS_PRODUCT_ID },
      {
        headers: buildInternalHeaders(
          'POST',
          '/organizational-profile/asset-org-limitations',
          { userId, orgId: billingOrgId, productId: HRMS_PRODUCT_ID },
        ),
      },
    );
    return response.data;
  }

  /**
   * Proxies Billing's check-restriction-by-feature using session-derived orgId.
   */
  async checkBillingRestrictionByFeatureFromSession(
    orgId: number,
    featureId: number,
  ) {
    const billingOrgId = await this.resolveBillingOrgId(orgId);
    const apiUrl = `${process.env.BILLING_API_URL}/organizational-profile/check-restriction-by-feature`;
    const response = await axios.post(
      apiUrl,
      { orgId: billingOrgId, featureId, productId: HRMS_PRODUCT_ID },
      {
        headers: buildInternalHeaders(
          'POST',
          '/organizational-profile/check-restriction-by-feature',
          { orgId: billingOrgId, featureId, productId: HRMS_PRODUCT_ID },
        ),
      },
    );
    return response.data;
  }

  /**
   * Proxies Billing's asset-org-subscription-details using session-derived tenant/user IDs.
   */
  async getBillingOrgSubscriptionDetailsFromSession(
    orgId: number,
    userId: number,
  ) {
    const billingOrgId = await this.resolveBillingOrgId(orgId);
    const apiUrl = `${process.env.BILLING_API_URL}/organizational-profile/asset-org-subscription-details`;
    const response = await axios.post(
      apiUrl,
      { userId, orgId: billingOrgId, productId: HRMS_PRODUCT_ID },
      {
        headers: buildInternalHeaders(
          'POST',
          '/organizational-profile/asset-org-subscription-details',
          { userId, orgId: billingOrgId, productId: HRMS_PRODUCT_ID },
        ),
      },
    );
    return response.data;
  }

  /**
   * Proxies Billing's asset-restrictions using session-derived tenant/user IDs.
   */
  async getBillingAssetRestrictionsFromSession(orgId: number, userId: number) {
    const billingOrgId = await this.resolveBillingOrgId(orgId);
    const apiUrl = `${process.env.BILLING_API_URL}/organizational-profile/asset-restrictions`;
    const response = await axios.post(
      apiUrl,
      { userId, orgId: billingOrgId, productId: HRMS_PRODUCT_ID },
      {
        headers: buildInternalHeaders(
          'POST',
          '/organizational-profile/asset-restrictions',
          { userId, orgId: billingOrgId, productId: HRMS_PRODUCT_ID },
        ),
      },
    );
    return response.data;
  }
}
