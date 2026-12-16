-- Server-side workflows exposed as RPC functions.
-- They run as definer so they can write across tables, and they check permissions themselves.

-- Guard role changes: no foreign roles, and only owners can create or demote owners.
create or replace function app.guard_membership_role() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_role public.roles;
  v_old_key text;
begin
  select * into v_role from public.roles where id = new.role_id;
  if v_role.org_id is not null and v_role.org_id <> new.org_id then
    raise exception 'role belongs to another organisation' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    select key into v_old_key from public.roles where id = old.role_id;
  end if;
  if auth.uid() is not null
     and (v_role.key = 'owner' or v_old_key = 'owner')
     and not app.has_permission(new.org_id, 'org.owner')
     -- the founding owner of a brand-new organisation
     and not (tg_op = 'INSERT' and new.user_id = auth.uid()
              and not exists (select 1 from public.memberships m where m.org_id = new.org_id))
     -- an owner invitation, issued by an owner, being accepted by its addressee
     and not (tg_op = 'INSERT' and new.user_id = auth.uid() and exists (
              select 1 from public.invitations i
              where i.org_id = new.org_id and i.role_id = new.role_id
                and i.email = lower(coalesce(auth.jwt() ->> 'email', ''))
                and i.accepted_at is null and i.revoked_at is null and i.expires_at > now())) then
    raise exception 'only an owner can assign or remove the owner role' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger memberships_role_guard before insert or update of role_id on public.memberships
  for each row execute function app.guard_membership_role();

create or replace function app.role_id(p_key text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.roles where org_id is null and key = p_key
$$;

-- Create an organisation with the caller as its owner.
create or replace function public.create_organisation(p_name text, p_slug text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_plan uuid;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select id into v_plan from public.plans where key = 'executive_starter';
  insert into public.organisations (name, slug, plan_id) values (trim(p_name), lower(p_slug), v_plan) returning id into v_org;
  insert into public.memberships (org_id, user_id, role_id) values (v_org, auth.uid(), app.role_id('owner'));
  return v_org;
end $$;

-- Invite a person. Returns the invitation id; the email is sent by the worker.
create or replace function public.create_invitation(
  p_org uuid, p_email text, p_role_key text, p_business_ids uuid[] default '{}', p_grants jsonb default '[]'::jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); -- 244 random bits
  v_invitation uuid;
  v_role uuid := app.role_id(p_role_key);
  v_org_name text;
  v_inviter text;
  v_grant jsonb;
begin
  if not app.has_permission(p_org, 'members.manage') then
    raise exception 'not allowed to invite members' using errcode = '42501';
  end if;
  if v_role is null then raise exception 'unknown role %', p_role_key using errcode = '22023'; end if;
  if p_role_key = 'owner' and not app.has_permission(p_org, 'org.owner') then
    raise exception 'only an owner can invite an owner' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_business_ids) b(id) where app.business_org(b.id) is distinct from p_org) then
    raise exception 'business does not belong to this organisation' using errcode = '42501';
  end if;
  if jsonb_typeof(p_grants) <> 'array' then raise exception 'grants must be an array' using errcode = '22023'; end if;
  for v_grant in select * from jsonb_array_elements(p_grants) loop
    if (v_grant ->> 'resource_type') = 'business' and app.business_org((v_grant ->> 'resource_id')::uuid) is distinct from p_org then
      raise exception 'grant targets another organisation' using errcode = '42501';
    end if;
    if exists (select 1 from jsonb_array_elements_text(v_grant -> 'permissions') p(k) where not exists (select 1 from public.permissions where key = p.k)) then
      raise exception 'unknown permission in grant' using errcode = '22023';
    end if;
  end loop;

  insert into public.invitations (org_id, email, role_id, business_ids, grants, token_hash, invited_by)
  values (p_org, lower(trim(p_email)), v_role, p_business_ids, p_grants, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid())
  returning id into v_invitation;

  select name into v_org_name from public.organisations where id = p_org;
  select coalesce(nullif(full_name, ''), email) into v_inviter from public.profiles where id = auth.uid();

  -- The raw token travels only in the job payload, which the worker deletes on completion.
  perform graphile_worker.add_job(
    'send_invitation_email',
    jsonb_build_object('invitation_id', v_invitation, 'org_id', p_org, 'email', lower(trim(p_email)),
      'organisation_name', v_org_name, 'inviter_name', v_inviter, 'role_key', p_role_key, 'token', v_token)::json,
    max_attempts := 8,
    job_key := 'invitation:' || v_invitation
  );
  return v_invitation;
end $$;

-- Accept an invitation as the signed-in user whose email matches.
create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.invitations;
  v_membership uuid;
  v_business uuid;
  v_grant jsonb;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select * into v_inv from public.invitations
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;
  if v_inv.id is null or v_inv.revoked_at is not null or v_inv.accepted_at is not null or v_inv.expires_at < now() then
    raise exception 'invitation is invalid or expired' using errcode = '22023';
  end if;
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> v_inv.email then
    raise exception 'invitation was sent to a different email address' using errcode = '42501';
  end if;

  insert into public.memberships (org_id, user_id, role_id, invited_by)
  values (v_inv.org_id, auth.uid(), v_inv.role_id, v_inv.invited_by)
  on conflict (org_id, user_id) do update set status = 'active'
  returning id into v_membership;

  foreach v_business in array v_inv.business_ids loop
    insert into public.business_members (org_id, business_id, membership_id)
    values (v_inv.org_id, v_business, v_membership) on conflict do nothing;
  end loop;
  for v_grant in select * from jsonb_array_elements(v_inv.grants) loop
    insert into public.access_grants (org_id, grantee_membership_id, resource_type, resource_id, permissions, expires_at, created_by)
    values (v_inv.org_id, v_membership, v_grant ->> 'resource_type', (v_grant ->> 'resource_id')::uuid,
      array(select jsonb_array_elements_text(v_grant -> 'permissions')),
      nullif(v_grant ->> 'expires_at', '')::timestamptz, v_inv.invited_by);
  end loop;

  update public.invitations set accepted_at = now() where id = v_inv.id;
  return v_inv.org_id;
end $$;

-- Called by the worker after an attempt to deliver an invitation email.
create or replace function app.record_invitation_delivery(p_invitation uuid, p_ok boolean, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  update public.invitations
  set delivery_status = case when p_ok then 'sent' else 'failed' end,
      delivery_error = case when p_ok then null else left(p_error, 500) end
  where id = p_invitation
  returning org_id into v_org;
  if v_org is not null then
    perform app.audit(v_org, case when p_ok then 'invitation.email_sent' else 'invitation.email_failed' end,
      'invitations', p_invitation, jsonb_build_object('error', left(p_error, 500)));
  end if;
end $$;

-- Entitlement check used by the app and the worker. Null limit means unlimited.
create or replace function public.entitlement(p_org uuid, p_feature text)
returns table (enabled boolean, limit_value bigint) language sql stable security definer set search_path = '' as $$
  select coalesce(pe.enabled, false), pe.limit_value
  from public.organisations o
  left join public.plan_entitlements pe on pe.plan_id = o.plan_id and pe.feature_key = p_feature
  where o.id = p_org and app.is_member(p_org)
$$;

revoke all on function public.create_organisation(text, text) from public, anon;
revoke all on function public.create_invitation(uuid, text, text, uuid[], jsonb) from public, anon;
revoke all on function public.accept_invitation(text) from public, anon;
revoke all on function public.entitlement(uuid, text) from public, anon;
grant execute on function public.create_organisation(text, text) to authenticated;
grant execute on function public.create_invitation(uuid, text, text, uuid[], jsonb) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
grant execute on function public.entitlement(uuid, text) to authenticated;
revoke execute on function app.record_invitation_delivery(uuid, boolean, text) from public, authenticated;
revoke execute on function app.audit(uuid, text, text, uuid, jsonb) from public, authenticated;
