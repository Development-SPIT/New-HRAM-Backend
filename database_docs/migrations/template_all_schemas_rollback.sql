-- TEMPLATE. Rollback of template_all_schemas.sql. Copy to <same name>_rollback.sql and edit.
-- Data in a removed column is lost: take a backup first.
-- One transaction, safe to run more than once.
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
    EXECUTE format('ALTER TABLE %I.example_table DROP COLUMN IF EXISTS example_column', s);
    RAISE NOTICE 'Changed %', s;
  END LOOP;
END
$$;

COMMIT;
