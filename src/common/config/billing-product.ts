/** HRMS in Billing's table pricing.products. Sent with every Billing call. */
export const HRMS_PRODUCT_ID = 2;

/**
 * Turn on only when the running Billing backend supports HRMS. An older Billing
 * ignores the product and would store HRMS data under the Asset organization or
 * user that happens to have the same id.
 */
export function isBillingReadyForHrms(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (env.BILLING_HRMS_ENABLED ?? '').trim().toLowerCase() === 'true';
}

const positiveId = (value: string | undefined, fallback: number): number => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : fallback;
};

/** Billing feature (pricing.features) that limits the number of users. */
export const userLimitFeatureId = (): number =>
  positiveId(process.env.HRMS_USER_FEATURE_ID, 3);

/** Billing feature (pricing.features) that limits the number of branches. */
export const branchLimitFeatureId = (): number =>
  positiveId(process.env.HRMS_BRANCH_FEATURE_ID, 1);

/** The screens use 1 for branches and 3 for users; Billing may use other ids. */
export function billingFeatureId(screenFeatureId: number): number {
  if (Number(screenFeatureId) === 3) return userLimitFeatureId();
  if (Number(screenFeatureId) === 1) return branchLimitFeatureId();
  return Number(screenFeatureId);
}
