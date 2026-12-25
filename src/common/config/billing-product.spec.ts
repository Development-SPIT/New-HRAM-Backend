import {
  billingFeatureId,
  branchLimitFeatureId,
  isBillingReadyForHrms,
  userLimitFeatureId,
} from './billing-product';

describe('Billing product settings', () => {
  const before = { ...process.env };
  afterEach(() => {
    process.env = { ...before };
  });

  it('talks to Billing only when the switch is on', () => {
    expect(isBillingReadyForHrms({})).toBe(false);
    expect(isBillingReadyForHrms({ BILLING_HRMS_ENABLED: 'false' })).toBe(false);
    expect(isBillingReadyForHrms({ BILLING_HRMS_ENABLED: ' True ' })).toBe(true);
  });

  it('uses features 3 and 1 unless other ids are set', () => {
    delete process.env.HRMS_USER_FEATURE_ID;
    process.env.HRMS_BRANCH_FEATURE_ID = 'abc';
    expect([userLimitFeatureId(), branchLimitFeatureId()]).toEqual([3, 1]);
    process.env.HRMS_USER_FEATURE_ID = '41';
    process.env.HRMS_BRANCH_FEATURE_ID = '42';
    expect([3, 1, 7].map(billingFeatureId)).toEqual([41, 42, 7]);
  });
});
