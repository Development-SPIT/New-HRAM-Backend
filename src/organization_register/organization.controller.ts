import { Controller, Post, Body, UseGuards, ExecutionContext, Res, Req, HttpException, HttpStatus, Get, Param } from '@nestjs/common';
import { OrganizationService } from './organization.service';
import { CreateOrganizationDto } from './create-organization.dto';
import { ResendOtpDto } from './dto/resend-otp.dto';  // Assuming you create a DTO for the request
import { Response, Request } from 'express';
import { InternalApiKeyGuard } from '../auth/internal-api-key.guard';
import { Public } from '../auth/public.decorator';
import { Throttle } from '@nestjs/throttler';
import { AuthThrottle } from '../auth/account-throttle';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';


@Controller('organization')
export class OrganizationController {
  constructor(private readonly organizationService: OrganizationService) {}

  // Called by Billing only: the sign-up page registers through Billing.
  @Public()
  @UseGuards(InternalApiKeyGuard)
  @Post('create')
  async createOrganization(@Body() createOrganizationDto: CreateOrganizationDto, context: ExecutionContext) {
    return await this.organizationService.createOrganization(createOrganizationDto, context);
  }
  

  @Public()
  @UseGuards(InternalApiKeyGuard)
  @Post('verify-user')
async verifyUserWithoutOtp(@Body('orgBillingId') orgBillingId: number) {
  return await this.organizationService.verifyBillingOrganization(orgBillingId);
}
  // NA-2852: how long the current OTP is valid (drives the resend countdown).
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('otp-status')
  async otpStatus(@Body('userId') userId: number) {
    return await this.organizationService.getOtpStatus(Number(userId));
  }

  @Public()
  @AuthThrottle(5, 10)
  @Post('resend-otp')
  async resendOtp(@Body() resendOtpDto: ResendOtpDto, context: ExecutionContext) {
    return await this.organizationService.resendOtp(resendOtpDto, context);
  }

  
  @Public()
  @UseGuards(InternalApiKeyGuard)
  @Post('create-customer-organisation')
  // @UseGuards(ApiKeyGuard)
  async createCustomerOrganization(@Body() createOrganizationDto: CreateOrganizationDto, context: ExecutionContext) {
    return await this.organizationService.createCustomerOrganization(createOrganizationDto, context);
  }

@Public()
@UseGuards(InternalApiKeyGuard)
@Post('store-asset-limitations')
async storeAssetLimitations(
  @Body() body: { orgId: number; billingOrgId: number; limitations: any[] },
  @Res() res: Response,
) {

  try {
    const { orgId, billingOrgId, limitations } = body;

    // 🔍 Validate input
    if (!orgId || !billingOrgId || !Array.isArray(limitations)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid input: orgId, billingOrgId, or limitations are missing/invalid',
      });
    }
    // 💾 Store limitations in the Asset DB
    await this.organizationService.storeOrgLimitationsInAssetDB(orgId, billingOrgId, limitations);

    return res.status(200).json({
      success: true,
      message: `✅ Limitations stored successfully for org ${orgId}`,
    });
  } catch (error) {
    console.error('❌ Error storing asset limitations:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to store asset limitations',
      error: safeErrorMessage(error),
    });
  }
}

@Public()
@UseGuards(InternalApiKeyGuard)
@Get('get-by-billing-org/:billingOrgId')
async getByBillingOrg(
  @Param('billingOrgId') billingOrgId: number,
) {
  try {
    const result = await this.organizationService.getByBillingOrgId(billingOrgId);

    return {
      success: true,
      message: 'Data fetched successfully',
      result,
    };
  } catch (error) {
    console.error('❌ Error fetching by billing org:', error);
    throw new HttpException(
      safeErrorMessage(error, 'Failed to fetch data'),
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}

  @Public()
  @UseGuards(InternalApiKeyGuard)
  @Post('update-asset-limitations')
  async updateAssetLimitations(
    @Body()
    body: {
      billingOrgId: number;
      limitations: {
        feature_id: number;
        plan_id: number;
        mapping_id?: number;
        override_value: string;
        default_value?: string;
        is_active?: boolean;
        is_deleted?: boolean;
      }[];
    },
  ) {
    try {
      const result = await this.organizationService.updateAssetLimitations(
        body.billingOrgId,
        body.limitations,
      );
      return {
        success: true,
        message: 'Asset limitations updated successfully',
        result,
      };
    } catch (error) {
      console.error('❌ Error updating asset limitations:', error);
      throw new HttpException(
        'Failed to update asset limitations',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
  
@Public()
@UseGuards(InternalApiKeyGuard)
@Post('check-asset-restriction-by-feature')
async checkAssetRestriction(
  @Body() body: { orgId: number; featureId: number },
  @Res() res: Response,
) {
  try {
    const { orgId, featureId } = body;

    if (!orgId || !featureId) {
      return res.status(HttpStatus.BAD_REQUEST).json({
        success: false,
        message: 'orgId or featureId is missing in request',
      });
    }

    const restriction = await this.organizationService.getRestrictionByFeatureId(orgId, featureId);

    if (!restriction) {
      return res.status(HttpStatus.NOT_FOUND).json({
        success: false,
        message: 'No restriction found for this feature in organization',
      });
    }

    return res.status(HttpStatus.OK).json({
      success: true,
      message: 'Fetched feature restriction successfully',
      data: restriction,
    });
  } catch (error) {
    console.error('❌ Error fetching feature restriction:', error);
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      success: false,
      message: safeErrorMessage(error, 'Failed to fetch feature restriction'),
    });
  }
}


@Public()
@UseGuards(InternalApiKeyGuard)
@Post('update-usage-count')
async updateUsageCount(
  @Body()
  body: {
    orgId: number;
    featureId: number;
    currentValue: string; // ✅ can be a number as string or text (e.g., "enabled")
  },
) {
  try {
    const result = await this.organizationService.updateUsageCount(
      body.orgId,
      body.featureId,
      body.currentValue,
    );

    return {
      success: true,
      message: 'Usage value updated successfully',
      result,
    };
  } catch (error) {
    console.error('❌ Error updating usage value:', error);
    throw new HttpException(
      'Failed to update usage value',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}


}
