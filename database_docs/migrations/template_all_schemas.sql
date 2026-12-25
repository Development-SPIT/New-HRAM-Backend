-- TEMPLATE. Copy to <ticket>_<what_it_does>_all_schemas.sql and edit.
-- Example: adds a column to every organization.
--
-- One change needs three edits, in the same commit:
--   1. this file, for organizations that already exist
--   2. <same name>_rollback.sql
--   3. the script in src/organization_register/onboarding_sql_scripts, for new organizations
-- For a change in schema public, leave out the loop and update 01_create_public_tables.sql.
--
-- One transaction: all organizations are changed, or none.
-- Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $$
DECLARE s text;
BEGIN
  IF current_database() ~* 'asset|billing' OR to_regclass('public.assets') IS NOT NULL THEN
    RAISE EXCEPTION 'This script is only for the HRMS database.';
  END IF;

  FOR s IN
    SELECT table_schema FROM information_schema.tables
    WHERE table_name = 'organizational_profile' AND table_schema LIKE 'org\_%'
    ORDER BY table_schema
  LOOP
    EXECUTE format('ALTER TABLE %I.example_table ADD COLUMN IF NOT EXISTS example_column text', s);
    RAISE NOTICE 'Changed %', s;
  END LOOP;
END
$$;

COMMIT;
