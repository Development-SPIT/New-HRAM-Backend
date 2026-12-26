-- Renames the HRMS limitation table and its two indexes to the HRMS name.
-- Run once on the HRMS database (hrms_management). Safe to run again.
-- Table data is kept. Take a backup before running it.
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
  IF to_regclass('public.asset_limitations') IS NOT NULL
     AND to_regclass('public.hrms_limitations') IS NULL THEN
    ALTER TABLE public.asset_limitations RENAME TO hrms_limitations;
  END IF;
END $$;

ALTER INDEX IF EXISTS public.idx_asset_limitations_billing_org
  RENAME TO idx_hrms_limitations_billing_org;
ALTER INDEX IF EXISTS public.idx_asset_limitations_org_plan_feature_active
  RENAME TO idx_hrms_limitations_org_plan_feature_active;

COMMIT;
