-- Auth hooks using Postgres functions (free plan compatible).
-- Replaces the on-user-signup edge function auth hook.

-- 1. Trigger: fires BEFORE INSERT on auth.users to provision org + user record
--    and stamp app_metadata so JWT claims are correct on first login.
CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_org_id  uuid;
  v_slug    text;
  v_domain  text;
BEGIN
  v_domain := split_part(NEW.email, '@', 2);
  v_slug   := regexp_replace(
                regexp_replace(v_domain, '\.[^.]+$', ''),
                '[^a-z0-9]', '-', 'g'
              ) || '-' || left(NEW.id::text, 8);

  INSERT INTO private.organisations (
    name, slug, plan,
    monthly_token_limit, token_overage_hard_cap,
    platform_invocations_per_month, platform_invocation_hard_cap
  )
  VALUES (
    COALESCE(NEW.raw_user_meta_data->>'organisation_name', v_slug),
    v_slug, 'free',
    500000, false,
    50, false
  )
  RETURNING id INTO v_org_id;

  INSERT INTO private.users (
    supabase_auth_id, organisation_id, email, display_name, role
  )
  VALUES (
    NEW.id,
    v_org_id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    'owner'
  );

  NEW.raw_app_meta_data := COALESCE(NEW.raw_app_meta_data, '{}'::jsonb)
    || jsonb_build_object('organisation_id', v_org_id, 'org_role', 'owner');

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_auth_user();

-- 2. Custom Access Token hook: injects org claims into every JWT.
--    Wire up in: Authentication → Hooks → Custom Access Token → Postgres function
--    Schema: private, Function: custom_access_token_hook
CREATE OR REPLACE FUNCTION private.custom_access_token_hook(event jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE
  v_org_id  text;
  v_role    text;
  claims    jsonb;
BEGIN
  claims   := event->'claims';
  v_org_id := event->'user_metadata'->'app_metadata'->>'organisation_id';
  v_role   := event->'user_metadata'->'app_metadata'->>'org_role';

  IF v_org_id IS NULL THEN
    SELECT
      raw_app_meta_data->>'organisation_id',
      raw_app_meta_data->>'org_role'
    INTO v_org_id, v_role
    FROM auth.users
    WHERE id = (event->>'user_id')::uuid;
  END IF;

  IF v_org_id IS NOT NULL THEN
    claims := claims
      || jsonb_build_object('organisation_id', v_org_id)
      || jsonb_build_object('org_role', COALESCE(v_role, 'member'));
  END IF;

  RETURN jsonb_build_object('claims', claims);
END;
$$;

GRANT EXECUTE ON FUNCTION private.custom_access_token_hook TO supabase_auth_admin;
REVOKE EXECUTE ON FUNCTION private.custom_access_token_hook FROM PUBLIC, anon, authenticated;
