-- Rollback of 01_create_public_tables.sql.
-- Works only while no organization exists. It refuses to run once there is
-- customer data, and on a database that is not HRMS.
BEGIN;

DO $$
BEGIN
  IF current_database() ~* 'asset|billing'
     OR to_regclass('public.assets') IS NOT NULL
     OR to_regclass('public.register_organization') IS NULL THEN
    RAISE EXCEPTION 'This is not an HRMS database. Nothing was removed.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.register_organization)
     OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname LIKE 'org\_%') THEN
    RAISE EXCEPTION 'Organizations exist. Nothing was removed.';
  END IF;
END
$$;

-- No CASCADE: an unknown dependency stops the rollback.
DROP TABLE
  public.in_app_notifications,
  public.asset_limitations,
  public.subscriptions,
  public.plans,
  public.sessions,
  public.register_user_login,
  public.register_organization,
  public.pincode_mapping,
  public.designation_config,
  public.department_config,
  public.industry_type_config,
  public.mail_config,
  public.sms_config,
  public.config;
DROP TYPE public.invite_status_enum;
DROP EXTENSION IF EXISTS pg_trgm;

COMMIT;
