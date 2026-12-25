import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import { OrganizationController } from './organization.controller';
import { OrganizationService } from './organization.service';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { InternalApiKeyGuard } from '../auth/internal-api-key.guard';

describe('OrganizationController', () => {
  let controller: OrganizationController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrganizationController],
      providers: [{ provide: OrganizationService, useValue: {} }],
    }).compile();

    controller = module.get<OrganizationController>(OrganizationController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});

/**
 * Regression check for the APP_GUARD hardening pass (2026-12-10).
 *
 * Billing calls store-asset-limitations / get-by-billing-org /
 * update-asset-limitations server-to-server, with no browser session, so
 * they must stay @Public() against the global JwtAuthGuard — and must
 * instead be behind InternalApiKeyGuard (shared-secret check) so they are
 * not left wide open. This pins the decorator wiring so a future edit
 * cannot silently drop either one without a test failing.
 *
 * Pure metadata check — no DB, no HTTP call, no dependency on the
 * (unrelated, pre-existing) TestingModule bootstrap above.
 */
describe('Billing -> HRMS S2S routes (APP_GUARD hardening)', () => {
  const GUARDS_METADATA = '__guards__'; // Nest's internal @UseGuards metadata key

  const isPublic = (method: Function) =>
    Reflect.getMetadata(IS_PUBLIC_KEY, method) === true;

  const hasInternalApiKeyGuard = (method: Function) => {
    const guards: Function[] = Reflect.getMetadata(GUARDS_METADATA, method) || [];
    return guards.includes(InternalApiKeyGuard);
  };

  it('store-asset-limitations is @Public() and behind InternalApiKeyGuard', () => {
    const method = OrganizationController.prototype.storeAssetLimitations;
    expect(isPublic(method)).toBe(true);
    expect(hasInternalApiKeyGuard(method)).toBe(true);
  });

  it('get-by-billing-org is @Public() and behind InternalApiKeyGuard', () => {
    const method = OrganizationController.prototype.getByBillingOrg;
    expect(isPublic(method)).toBe(true);
    expect(hasInternalApiKeyGuard(method)).toBe(true);
  });

  it('update-asset-limitations is @Public() and behind InternalApiKeyGuard', () => {
    const method = OrganizationController.prototype.updateAssetLimitations;
    expect(isPublic(method)).toBe(true);
    expect(hasInternalApiKeyGuard(method)).toBe(true);
  });

  it('check-asset-restriction-by-feature and update-usage-count, called by HRMS itself, are behind InternalApiKeyGuard', () => {
    for (const method of [
      OrganizationController.prototype.checkAssetRestriction,
      OrganizationController.prototype.updateUsageCount,
    ]) {
      expect(isPublic(method)).toBe(true);
      expect(hasInternalApiKeyGuard(method)).toBe(true);
    }
  });

  it('create, create-customer-organisation and verify-user, called by Billing, are behind InternalApiKeyGuard', () => {
    for (const method of [
      OrganizationController.prototype.createOrganization,
      OrganizationController.prototype.createCustomerOrganization,
      OrganizationController.prototype.verifyUserWithoutOtp,
    ]) {
      expect(hasInternalApiKeyGuard(method)).toBe(true);
    }
  });

  it('pre-existing public routes were not disturbed by this change', () => {
    expect(isPublic(OrganizationController.prototype.createOrganization)).toBe(true);
    expect(isPublic(OrganizationController.prototype.verifyUserWithoutOtp)).toBe(true);
    expect(isPublic(OrganizationController.prototype.otpStatus)).toBe(true);
    expect(isPublic(OrganizationController.prototype.resendOtp)).toBe(true);
    expect(isPublic(OrganizationController.prototype.createCustomerOrganization)).toBe(true);
  });
});
