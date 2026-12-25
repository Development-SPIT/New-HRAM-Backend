-- Creates the HRMS database and its own database user.
-- Run with psql as a PostgreSQL administrator, connected to the "postgres" database:
--   psql -h <host> -U <admin> -d postgres -f database_docs/setup/01_create_database.sql
-- Other names: add  -v db_name=<name> -v db_user=<name>
--
-- The user owns this database only. It must be the only user in the HRMS .env,
-- and it must never get rights on the Asset or Billing database.
-- Safe to repeat: an existing user or database is not changed.
\set ON_ERROR_STOP on
\if :{?db_name} \else \set db_name hrms_management \endif
\if :{?db_user} \else \set db_user hrms_app \endif

SELECT :'db_name' ~* 'asset|billing' OR :'db_user' = 'postgres' AS wrong_name \gset
\if :wrong_name
  \echo 'Stopped: use a new HRMS database name and a separate HRMS user.'
  \quit
\endif

-- No password here: the user cannot sign in until the next step sets one.
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE', :'db_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'db_user')
\gexec

-- An administrator who is not a superuser may only create a database for a
-- role it belongs to.
SELECT format('GRANT %I TO CURRENT_USER', :'db_user')
WHERE NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
\gexec

SELECT format('CREATE DATABASE %I OWNER %I ENCODING ''UTF8'' TEMPLATE template0', :'db_name', :'db_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name')
\gexec

-- By default every user of the server may connect to every database.
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db_name')
\gexec

\connect :db_name
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SELECT format('GRANT ALL ON SCHEMA public TO %I', :'db_user')
\gexec

\echo 'Database ready. Now set the password of the HRMS user:'
\echo '  \\password' :db_user
