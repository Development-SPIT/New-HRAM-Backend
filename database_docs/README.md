# HRMS database scripts

The HRMS database is independent. No script reads or changes the HRMS or Billing database, and every script stops when it finds one of them.

## New database with psql: execution order

Run the commands in `D:\HRMS\HRMS-Backend`. The export `lookup-data.sql` is expected in `D:\HRMS`. `<host>` is the PostgreSQL server and `<admin>` a PostgreSQL administrator. psql asks for each password.

| # | Step | Command | Needs |
|---|---|---|---|
| 1 | Create the database `hrms_management` and the user `hrms_app` | `psql -h <host> -U <admin> -d postgres -f database_docs/setup/01_create_database.sql` | PostgreSQL 13 or later |
| 2 | Set the password of `hrms_app` | `psql -h <host> -U <admin> -d postgres -c "\password hrms_app"` | 1 |
| 3 | Create the shared tables | `psql -h <host> -U hrms_app -d hrms_management -v ON_ERROR_STOP=1 -f database_docs/public/01_create_public_tables.sql` | 2 |
| 4 | Load the lookup data exported from HRMS | `psql -h <host> -U hrms_app -d hrms_management -v ON_ERROR_STOP=1 -1 -f ../lookup-data.sql` | 3 |
| 5 | Add the departments and set the counters | `psql -h <host> -U hrms_app -d hrms_management -v ON_ERROR_STOP=1 -f database_docs/public/02_seed_lookup_data.sql` | 3, after 4 |
| 6 | Put the host, port, database, user and password in the HRMS `.env` | | 2 |
| 7 | Start the backend | | 3, 6 |

Step 4 can wait, but no organization can register without industry types. If step 5 ran first, run `02_seed_lookup_data_rollback.sql` before step 4, then repeat step 5.

Use the user `hrms_app` in steps 3 to 5, not the administrator. Otherwise the backend has no rights on the tables.

## New database with pgAdmin

Use this when the database `hrms_management` was created in pgAdmin. `setup/01_create_database.sql` only works in psql, so skip it.

1. Right-click `hrms_management`, open **Query Tool** and run this once as an administrator. Leave out the first line if `hrms_app` exists.

```sql
CREATE ROLE hrms_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER DATABASE hrms_management OWNER TO hrms_app;
REVOKE ALL ON DATABASE hrms_management FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO hrms_app;
SET ROLE hrms_app;
```

2. In the same tab, open and run `public/01_create_public_tables.sql`, then `D:\HRMS\lookup-data.sql`, then `public/02_seed_lookup_data.sql`. In a new tab, run `SET ROLE hrms_app;` first.
3. Set the password: **Login/Group Roles > hrms_app > Properties > Definition**.
4. Check the owner. The result must be one row, `hrms_app` with 14 tables:

```sql
SELECT tableowner, count(*) FROM pg_tables WHERE schemaname = 'public' GROUP BY tableowner;
```

## Organization schemas

There is no script to run by hand. When a customer registers, the backend creates the schema `org_<name>` in one transaction, in this order:

1. Types, then `organizational_profile` and `organization_roles`
2. Permission lists: `domains`, `actions`, `modules`, `submodules`, `module_submodule_actions`, `casbin_rule`, `special_permissions_master`
3. `users`, `departments`, `designations`, `branches`
4. Default roles and their permissions, then `policy_attributes`
5. The first user, as Super Admin
6. `org_stats`, `support_tickets`, `organization_setup_progress`, the progress function, `user_setup_progress` with its trigger
7. Foreign keys, then indexes

Files: `src/organization_register/onboarding_sql_scripts` and `src/organization_register/default_permissions`. Order: `src/organization_register/utils/OrganisationSchemaManager.ts`.

## Changes after the first release

1. Copy `migrations/template_all_schemas.sql` and its rollback. Name them `<ticket>_<what_it_does>_all_schemas.sql` and `<same name>_rollback.sql`.
2. Make the same change in the onboarding script, so that new organizations get it too.
3. Back up the database, then run the file with `hrms_app` and `-v ON_ERROR_STOP=1`.

## Rollback

| Script | Rollback | Limit |
|---|---|---|
| `setup/01_create_database.sql` | By hand: `DROP DATABASE hrms_management;` then `DROP ROLE hrms_app;` | Removes everything. Check the server and the name first |
| `public/01_create_public_tables.sql` | `public/01_create_public_tables_rollback.sql` | Refuses when an organization exists |
| `public/02_seed_lookup_data.sql`, `lookup-data.sql` | `public/02_seed_lookup_data_rollback.sql` | Stops when an industry type is in use |
| Organization schema | Not needed: a failed creation leaves nothing behind | |
| `migrations/*` | The `_rollback.sql` file next to it | Data in removed columns is lost |

## Renaming the limitation table (once, on existing databases)

If `hrms_management` was created before the rename of the table `asset_limitations` to `hrms_limitations`, run `migrations/rename_asset_limitations_to_hrms_limitations.sql` as `hrms_app`, after the backup. New databases do not need it. The rollback script has the old names.
