CREATE SCHEMA IF NOT EXISTS private;
CREATE SCHEMA IF NOT EXISTS api;

CREATE TABLE private.organisations (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                        varchar(255) NOT NULL,
  slug                        varchar(100) NOT NULL,
  plan                        varchar(50)  NOT NULL DEFAULT 'free',
  stripe_customer_id          varchar(100),
  stripe_subscription_id      varchar(100),
  monthly_token_limit         bigint       NOT NULL DEFAULT 500000,
  token_overage_hard_cap      boolean      NOT NULL DEFAULT false,
  platform_invocations_per_month integer,
  platform_invocation_hard_cap   boolean   NOT NULL DEFAULT false,
  created_at                  timestamptz  NOT NULL DEFAULT now(),
  updated_at                  timestamptz  NOT NULL DEFAULT now(),
  deleted_at                  timestamptz,

  CONSTRAINT organisations_slug_format CHECK (slug ~ '^[a-z0-9-]+$'),
  CONSTRAINT organisations_plan_valid  CHECK (plan IN ('free','pro','team','enterprise'))
);

CREATE UNIQUE INDEX organisations_slug_active_idx
  ON private.organisations (slug)
  WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER organisations_updated_at
  BEFORE UPDATE ON private.organisations
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
