-- Lookup lists of the HRMS database. Run after 01_create_public_tables.sql.
-- If lookup-data.sql (the export from Asset) is available, load it before this
-- file: it holds the industry types, designations and pincodes with their ids.
-- Safe to repeat: existing rows are not changed.
-- Rollback: 02_seed_lookup_data_rollback.sql
BEGIN;

DO $$
BEGIN
  IF current_database() ~* 'asset|billing' OR to_regclass('public.assets') IS NOT NULL THEN
    RAISE EXCEPTION 'This script is only for the HRMS database.';
  END IF;
END
$$;

-- Loaded rows bring their own ids, so move the id counters behind them first
SELECT setval(pg_get_serial_sequence('public.industry_type_config', 'industry_id'),
  GREATEST((SELECT COALESCE(MAX(industry_id), 0) FROM public.industry_type_config), 1),
  EXISTS (SELECT 1 FROM public.industry_type_config));
SELECT setval(pg_get_serial_sequence('public.department_config', 'department_id'),
  GREATEST((SELECT COALESCE(MAX(department_id), 0) FROM public.department_config), 1),
  EXISTS (SELECT 1 FROM public.department_config));
SELECT setval(pg_get_serial_sequence('public.designation_config', 'designation_id'),
  GREATEST((SELECT COALESCE(MAX(designation_id), 0) FROM public.designation_config), 1),
  EXISTS (SELECT 1 FROM public.designation_config));
SELECT setval(pg_get_serial_sequence('public.pincode_mapping', 'id'),
  GREATEST((SELECT COALESCE(MAX(id), 0) FROM public.pincode_mapping), 1),
  EXISTS (SELECT 1 FROM public.pincode_mapping));

-- Department suggestions, from Asset's database_docs/public/department-config.md
INSERT INTO public.department_config (department_name) VALUES
  ('Human Resources (HR)'),
  ('Finance'),
  ('Accounts'),
  ('Sales'),
  ('Marketing'),
  ('Research and Development (R&D)'),
  ('Engineering'),
  ('Purchase / Procurement'),
  ('Operations'),
  ('Production'),
  ('Quality Control (QC)'),
  ('Quality Assurance (QA)'),
  ('Packaging and Dispatch'),
  ('Store'),
  ('Maintenance'),
  ('Information Technology (IT)'),
  ('Support/ Customer Service'),
  ('Administration'),
  ('Software Development'),
  ('Project Management')
ON CONFLICT (department_name) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.industry_type_config) THEN
    RAISE WARNING 'No industry types: organizations cannot register until lookup-data.sql is loaded.';
  END IF;
END
$$;

COMMIT;

SELECT 'industry types' AS list, count(*) FROM public.industry_type_config
UNION ALL SELECT 'departments', count(*) FROM public.department_config
UNION ALL SELECT 'designations', count(*) FROM public.designation_config
UNION ALL SELECT 'pincodes', count(*) FROM public.pincode_mapping;
