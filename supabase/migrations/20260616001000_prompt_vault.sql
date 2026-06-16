alter table private.prompt_versions
  add column if not exists vault_secret_id uuid references vault.secrets(id);

alter table private.prompt_versions
  alter column user_prompt_template drop not null;

do $$
declare
  pv record;
  secret_id uuid;
begin
  for pv in
    select id, user_prompt_template from private.prompt_versions
    where user_prompt_template is not null and vault_secret_id is null
  loop
    select vault.create_secret(
      pv.user_prompt_template,
      'prompt_version_' || pv.id::text,
      'Prompt template for version ' || pv.id::text
    ) into secret_id;

    update private.prompt_versions
    set vault_secret_id = secret_id, user_prompt_template = null
    where id = pv.id;
  end loop;
end $$;

create or replace view private.prompt_versions_with_template as
select
  pv.id,
  pv.prompt_id,
  pv.version_number,
  pv.label,
  pv.is_stable,
  pv.variables,
  pv.system_prompt,
  pv.created_at,
  pv.vault_secret_id,
  coalesce(
    (select decrypted_secret from vault.decrypted_secrets where id = pv.vault_secret_id),
    pv.user_prompt_template
  ) as template_text
from private.prompt_versions pv;

grant select on private.prompt_versions_with_template to service_role;

create or replace function private.create_prompt_version_with_vault(
  p_prompt_id uuid,
  p_version_number int,
  p_label text,
  p_template_text text,
  p_variable_schema jsonb
) returns table(id uuid, vault_secret_id uuid)
security definer
language plpgsql as $$
declare
  v_secret_id uuid;
  v_version_id uuid;
  v_user_id uuid;
begin
  select u.id into v_user_id
  from private.users u
  where u.supabase_auth_id = auth.uid();

  if not exists (
    select 1 from private.prompts
    where id = p_prompt_id
      and organisation_id = private.current_org_id()
      and deleted_at is null
  ) then
    raise exception 'Prompt not found or access denied';
  end if;

  select vault.create_secret(
    p_template_text,
    'prompt_' || p_prompt_id || '_v' || p_version_number,
    'Prompt version template'
  ) into v_secret_id;

  insert into private.prompt_versions(prompt_id, created_by, version_number, label, variables, vault_secret_id)
  values (p_prompt_id, v_user_id, p_version_number, p_label, p_variable_schema, v_secret_id)
  returning private.prompt_versions.id, private.prompt_versions.vault_secret_id
  into v_version_id, v_secret_id;

  return query select v_version_id, v_secret_id;
end $$;

grant execute on function private.create_prompt_version_with_vault to service_role;
grant execute on function private.create_prompt_version_with_vault to authenticated;
