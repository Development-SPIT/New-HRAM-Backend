-- Shared tables of the HRMS database (schema: public).
-- Execution order: database_docs/README.md. Rollback: 01_create_public_tables_rollback.sql
-- Run once on an empty HRMS database, before the first organization is created.
-- Never run this file on the Asset or Billing database.
--
-- Structure: Asset table documents (database_docs/public and
-- database_docs/tables/organization-register) and the HRMS entities.
-- Safe to repeat: existing objects are not changed.

BEGIN;

-- Name search on users and branches (used by the organization indexes)
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

DO $$
BEGIN
  IF to_regclass('public.assets') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM information_schema.tables WHERE table_name = 'asset_stock_serials'
     ) THEN
    RAISE EXCEPTION 'Asset tables found. This script is only for the HRMS database.';
  END IF;

  IF to_regtype('public.invite_status_enum') IS NULL THEN
    CREATE TYPE public.invite_status_enum AS ENUM ('INVITED', 'ACCEPTED', 'EXPIRED', 'REVOKED');
  END IF;
END
$$;

-- ============================================================
-- Lookup lists
-- ============================================================
CREATE TABLE IF NOT EXISTS public.industry_type_config (
  industry_id   serial PRIMARY KEY,
  industry_name character varying(150) NOT NULL,
  created_at    timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at    timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  is_active     boolean DEFAULT true,
  is_deleted    boolean DEFAULT false,
  CONSTRAINT industry_type_config_industry_name_key UNIQUE (industry_name)
);
-- Same sequence name as in Asset, so its lookup data can be loaded unchanged
ALTER SEQUENCE IF EXISTS public.industry_type_config_industry_id_seq RENAME TO industrytype_industry_id_seq;
CREATE INDEX IF NOT EXISTS idx_industry_type_config_active_deleted
  ON public.industry_type_config (is_active, is_deleted);

CREATE TABLE IF NOT EXISTS public.department_config (
  department_id   serial PRIMARY KEY,
  department_name character varying(100) NOT NULL,
  created_at      timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at      timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  is_active       boolean DEFAULT true,
  is_deleted      boolean DEFAULT false,
  CONSTRAINT department_config_department_name_key UNIQUE (department_name)
);
-- Same sequence name as in Asset, so its lookup data can be loaded unchanged
ALTER SEQUENCE IF EXISTS public.department_config_department_id_seq RENAME TO department_department_id_seq;
CREATE INDEX IF NOT EXISTS idx_department_config_active_deleted
  ON public.department_config (is_active, is_deleted);

CREATE TABLE IF NOT EXISTS public.designation_config (
  designation_id   serial PRIMARY KEY,
  designation_name character varying(150) NOT NULL,
  created_at       timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at       timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  is_active        boolean DEFAULT true,
  is_deleted       boolean DEFAULT false,
  department_id    integer,
  CONSTRAINT designation_config_designation_name_key UNIQUE (designation_name),
  CONSTRAINT designation_config_department_id_fkey FOREIGN KEY (department_id)
    REFERENCES public.department_config (department_id)
);
-- Same sequence name as in Asset, so its lookup data can be loaded unchanged
ALTER SEQUENCE IF EXISTS public.designation_config_designation_id_seq RENAME TO designation_designation_id_seq;
CREATE INDEX IF NOT EXISTS idx_designation_config_active_deleted
  ON public.designation_config (is_active, is_deleted);
CREATE INDEX IF NOT EXISTS idx_designation_config_department
  ON public.designation_config (department_id);

-- Not documented in Asset: types and index are taken from the entity and its query
CREATE TABLE IF NOT EXISTS public.pincode_mapping (
  id      serial PRIMARY KEY,
  pincode character varying(10) NOT NULL,
  city    character varying(150) NOT NULL,
  state   character varying(100) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pincode_mapping_pincode
  ON public.pincode_mapping (pincode);

-- ============================================================
-- Organizations and sign-in
-- ============================================================
CREATE TABLE IF NOT EXISTS public.register_organization (
  organization_id          serial PRIMARY KEY,
  organization_name        character varying NOT NULL,
  organization_schema_name character varying NOT NULL,
  industry_type_id         integer,
  CONSTRAINT register_organization_industry_type_id_fkey FOREIGN KEY (industry_type_id)
    REFERENCES public.industry_type_config (industry_id)
);
CREATE INDEX IF NOT EXISTS idx_register_organization_industry_type
  ON public.register_organization (industry_type_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_register_organization_schema_name
  ON public.register_organization (organization_schema_name);

CREATE TABLE IF NOT EXISTS public.register_user_login (
  user_id               serial PRIMARY KEY,
  organization_id       integer NOT NULL,
  first_name            character varying,
  last_name             character varying,
  users_business_email  character varying,
  phone_number          character varying,
  password              character varying,
  otp                   character varying(6),
  otp_expiry            timestamp without time zone,
  verified              boolean DEFAULT false,
  "refreshToken"        character varying(255),
  "passwordSet"         boolean DEFAULT false,
  is_primary_user       character(1) DEFAULT 'N',
  username              character varying(50),
  created_by            integer,
  "passwordReset"       character(1) DEFAULT 'N',
  is_active             integer DEFAULT 1,
  is_deleted            integer DEFAULT 0,
  org_billing_id        integer,
  last_login_at         timestamp without time zone,
  force_password_change boolean DEFAULT false,
  invite_status         public.invite_status_enum,
  invite_expires_at     timestamp without time zone
);
CREATE INDEX IF NOT EXISTS idx_register_user_login_org_active_deleted
  ON public.register_user_login (organization_id, is_active, is_deleted);
CREATE INDEX IF NOT EXISTS idx_register_user_login_primary_user_org
  ON public.register_user_login (organization_id, is_primary_user)
  WHERE is_deleted = 0;
CREATE UNIQUE INDEX IF NOT EXISTS uq_register_user_login_email_active
  ON public.register_user_login (users_business_email)
  WHERE is_deleted = 0;

CREATE TABLE IF NOT EXISTS public.sessions (
  session_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       bigint,
  device_name   character varying(255),
  device_type   character varying(20),
  ip_address    character varying(45),
  location      character varying(255),
  user_agent    text,
  is_active     boolean DEFAULT true,
  is_blocked    boolean DEFAULT false,
  login_at      timestamp without time zone,
  last_seen     timestamp without time zone,
  expires_at    timestamp without time zone,
  logout_at     timestamp without time zone,
  refresh_token text,
  created_at    timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at    timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  is_deleted    numeric DEFAULT 0,
  force_logout  boolean DEFAULT false,
  remember_me   boolean NOT NULL DEFAULT false,
  CONSTRAINT sessions_device_type_check
    CHECK (device_type IN ('desktop', 'mobile', 'tablet', 'browser'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_active
  ON public.sessions (expires_at)
  WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_sessions_user_active
  ON public.sessions (user_id, is_active, is_deleted)
  WHERE is_deleted = 0 AND is_active = true;

-- ============================================================
-- Billing data kept in HRMS
-- ============================================================
CREATE TABLE IF NOT EXISTS public.plans (
  plan_id               serial PRIMARY KEY,
  plan_name             character varying(255) NOT NULL,
  price                 numeric(10,2) NOT NULL,
  features              jsonb NOT NULL,
  billing_cycle         character varying(20) NOT NULL,
  user_limit            integer NOT NULL,
  storage_limit_gb      bigint NOT NULL,
  department_limit      integer NOT NULL,
  destination_limit     integer NOT NULL,
  created_at            timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at            timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  branch_limit          integer NOT NULL DEFAULT 0,
  employee_limit        integer NOT NULL DEFAULT 0,
  discounted_percentage numeric,
  CONSTRAINT plans_billing_cycle_check CHECK (billing_cycle IN ('MONTHLY', 'YEARLY'))
);
CREATE INDEX IF NOT EXISTS idx_plans_billing_cycle ON public.plans (billing_cycle);

CREATE TABLE IF NOT EXISTS public.subscriptions (
  subscription_id         serial PRIMARY KEY,
  organization_profile_id integer NOT NULL,
  plan_id                 integer NOT NULL,
  payment_status          character varying(20) NOT NULL,
  payment_mode            character varying(20) NOT NULL,
  permissions_features    jsonb,
  start_date              date NOT NULL,
  renewal_date            date NOT NULL,
  created_at              timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at              timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  license_no              character varying(50),
  invoice_number          character varying(50),
  price                   numeric NOT NULL,
  discounted_price        numeric,
  discounted_percentage   numeric,
  grand_total             numeric NOT NULL,
  CONSTRAINT fk_plan FOREIGN KEY (plan_id) REFERENCES public.plans (plan_id),
  CONSTRAINT subscriptions_payment_status_check
    CHECK (payment_status IN ('PENDING', 'COMPLETED', 'FAILED', 'CANCELED')),
  CONSTRAINT subscriptions_payment_mode_check
    CHECK (payment_mode IN ('CREDIT_CARD', 'DEBIT_CARD', 'PAYPAL', 'BANK_TRANSFER', 'OFFLINE', 'ONLINE', 'TRAIL_USAGE'))
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_org_payment_renewal
  ON public.subscriptions (organization_profile_id, payment_status, renewal_date);
CREATE INDEX IF NOT EXISTS idx_subscriptions_plan_payment
  ON public.subscriptions (plan_id, payment_status);

-- Plan limits copied from Billing. The name is kept because the HRMS code and
-- the Billing calls use it; it holds no asset data.
CREATE TABLE IF NOT EXISTS public.asset_limitations (
  limitation_id  serial PRIMARY KEY,
  org_id         integer NOT NULL,
  plan_id        integer NOT NULL,
  feature_id     integer NOT NULL,
  mapping_id     integer,
  override_value text,
  default_value  text,
  is_active      boolean DEFAULT true,
  is_deleted     boolean DEFAULT false,
  created_at     timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  updated_at     timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  billing_org_id integer,
  current_usage  character varying
);
CREATE INDEX IF NOT EXISTS idx_asset_limitations_billing_org
  ON public.asset_limitations (billing_org_id)
  WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_asset_limitations_org_plan_feature_active
  ON public.asset_limitations (org_id, plan_id, feature_id, is_active)
  WHERE is_deleted = false;

-- ============================================================
-- Notifications and settings
-- ============================================================
CREATE TABLE IF NOT EXISTS public.in_app_notifications (
  notification_id     serial PRIMARY KEY,
  recipient_type      character varying(20),
  recipient_id        character varying(50),
  event_id            integer,
  template_version_id integer,
  title               character varying(255),
  message             text,
  data                jsonb,
  is_read             boolean DEFAULT false,
  created_at          timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
  organization_id     integer,
  redirect_key        character varying(100),
  redirect_params     jsonb,
  is_deleted          boolean DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_notifications_timeline
  ON public.in_app_notifications (organization_id, recipient_id, created_at DESC)
  WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_notifications_unread_badge
  ON public.in_app_notifications (organization_id, recipient_id, is_read, is_deleted)
  WHERE is_deleted = false AND is_read = false;

-- smtp_password and api_key hold encrypted values (gcm:...), never plain text
CREATE TABLE IF NOT EXISTS public.mail_config (
  mail_config_id   serial PRIMARY KEY,
  smtp_host        character varying(255) NOT NULL,
  smtp_port        integer NOT NULL,
  smtp_username    character varying(255) NOT NULL,
  smtp_password    text NOT NULL,
  smtp_from_email  character varying(255) NOT NULL,
  smtp_from_name   character varying(255),
  use_tls          boolean DEFAULT true,
  use_ssl          boolean DEFAULT false,
  created_at       timestamp without time zone DEFAULT now(),
  updated_at       timestamp without time zone DEFAULT now(),
  is_active        integer DEFAULT 1,
  smtp_reply_email character varying(200),
  CONSTRAINT mail_config_smtp_port_check CHECK (smtp_port > 0),
  CONSTRAINT mail_config_smtp_password_encrypted CHECK (smtp_password LIKE 'gcm:%')
);

CREATE TABLE IF NOT EXISTS public.sms_config (
  sms_config_id serial PRIMARY KEY,
  base_url      character varying(255) NOT NULL,
  api_key       text NOT NULL,
  sender_id     character varying(20) NOT NULL,
  sms_type      character varying(20) DEFAULT 'TRANS',
  is_active     boolean DEFAULT true,
  created_at    timestamp without time zone DEFAULT now(),
  updated_at    timestamp without time zone DEFAULT now(),
  CONSTRAINT sms_config_api_key_encrypted CHECK (api_key LIKE 'gcm:%')
);

-- Not documented in Asset: types are taken from the entity
CREATE TABLE IF NOT EXISTS public.config (
  id    serial PRIMARY KEY,
  key   character varying NOT NULL,
  value character varying NOT NULL,
  CONSTRAINT config_key_key UNIQUE (key)
);

COMMIT;
