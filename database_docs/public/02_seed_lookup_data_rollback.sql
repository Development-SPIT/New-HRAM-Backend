-- Rollback of 02_seed_lookup_data.sql and lookup-data.sql: empties the four
-- lookup lists. It stops when an organization already uses an industry type.
-- Also use it before loading lookup-data.sql if 02 was run first.
BEGIN;

DO $$
BEGIN
  IF current_database() ~* 'asset|billing'
     OR to_regclass('public.assets') IS NOT NULL
     OR to_regclass('public.register_organization') IS NULL THEN
    RAISE EXCEPTION 'This is not an HRMS database. Nothing was removed.';
  END IF;
END
$$;

DELETE FROM public.designation_config;
DELETE FROM public.department_config;
DELETE FROM public.industry_type_config;
DELETE FROM public.pincode_mapping;

COMMIT;
