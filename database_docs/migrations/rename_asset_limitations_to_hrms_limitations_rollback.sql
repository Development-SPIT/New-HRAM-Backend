-- Rollback of rename_asset_limitations_to_hrms_limitations.sql.
-- Only use it when the HRMS backend is stopped and the old backend is restored.
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
  IF current_database() ~* 'asset|billing' THEN
    RAISE EXCEPTION 'This script is only for the HRMS database.';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.hrms_limitations') IS NOT NULL
     AND to_regclass('public.asset_limitations') IS NULL THEN
    ALTER TABLE public.hrms_limitations RENAME TO asset_limitations;
  END IF;
END $$;

ALTER INDEX IF EXISTS public.idx_hrms_limitations_billing_org
  RENAME TO idx_asset_limitations_billing_org;
ALTER INDEX IF EXISTS public.idx_hrms_limitations_org_plan_feature_active
  RENAME TO idx_asset_limitations_org_plan_feature_active;

COMMIT;
