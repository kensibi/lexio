CREATE TABLE private.users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id   uuid        NOT NULL REFERENCES private.organisations(id),
  supabase_auth_id  uuid        NOT NULL,
  email             varchar(320) NOT NULL,
  display_name      varchar(255),
  role              varchar(50)  NOT NULL DEFAULT 'member',
  created_at        timestamptz  NOT NULL DEFAULT now(),
  last_login_at     timestamptz,
  deleted_at        timestamptz,

  CONSTRAINT users_role_valid CHECK (role IN ('owner','admin','member','viewer'))
);

CREATE UNIQUE INDEX users_supabase_auth_id_idx ON private.users (supabase_auth_id);
CREATE UNIQUE INDEX users_email_idx            ON private.users (email);
CREATE INDEX        users_org_idx              ON private.users (organisation_id);
