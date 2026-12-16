-- Access control: permission helpers, Row Level Security, audit triggers.
-- All authorisation rules live in the app.* helpers so policies stay short.

-- MFA: a role can require an aal2 session (TOTP verified) before any of its permissions apply.
create or replace function app.session_aal() returns text
language sql stable as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1')
$$;

-- Active membership of the current user in an organisation, honouring the role's MFA rule.
create or replace function app.current_membership(p_org uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id
  from public.memberships m
  join public.roles r on r.id = m.role_id
  where m.org_id = p_org
    and m.user_id = auth.uid()
    and m.status = 'active'
    and (not r.requires_mfa or app.session_aal() = 'aal2')
  limit 1
$$;

create or replace function app.is_member(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.current_membership(p_org) is not null
$$;

-- Organisation-wide permission through the member's role.
create or replace function app.has_permission(p_org uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.roles r on r.id = m.role_id
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.org_id = p_org
      and m.user_id = auth.uid()
      and m.status = 'active'
      and (not r.requires_mfa or app.session_aal() = 'aal2')
      and rp.permission_key = p_permission
  )
$$;

-- Permission on one resource through a scoped grant.
create or replace function app.has_grant(p_org uuid, p_resource_type text, p_resource uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.access_grants g
    where g.org_id = p_org
      and g.grantee_membership_id = app.current_membership(p_org)
      and g.resource_type = p_resource_type
      and g.resource_id = p_resource
      and p_permission = any (g.permissions)
      and (g.expires_at is null or g.expires_at > now())
  )
$$;

create or replace function app.business_org(p_business uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select org_id from public.businesses where id = p_business
$$;

-- Can the current user see this business at all?
-- Takes the organisation explicitly so policies never re-read the businesses table
-- (a row being inserted is not yet visible to a lookup inside the same statement).
create or replace function app.can_see_business(p_org uuid, p_business uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_membership uuid;
begin
  if p_org is null or p_business is null then return false; end if;
  v_membership := app.current_membership(p_org);
  if v_membership is null then return false; end if;
  return app.has_permission(p_org, 'business.view_all')
    or exists (select 1 from public.business_members bm where bm.business_id = p_business and bm.membership_id = v_membership)
    or app.has_grant(p_org, 'business', p_business, 'business.view');
end $$;

-- Can the current user change records inside this business?
create or replace function app.can_edit_business(p_org uuid, p_business uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.can_see_business(p_org, p_business) then return false; end if;
  return app.has_permission(p_org, 'business.edit')
    or app.has_grant(p_org, 'business', p_business, 'business.edit');
end $$;

-- Write an audit event as the current user (or system when there is none).
create or replace function app.audit(p_org uuid, p_action text, p_target_type text, p_target uuid, p_metadata jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_events (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values (p_org, case when auth.uid() is null then 'system' else 'user' end, auth.uid(), p_action, p_target_type, p_target, coalesce(p_metadata, '{}'::jsonb))
$$;

-- Generic audit trigger for administrative tables.
create or replace function app.audit_row_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_org uuid := nullif(v_row ->> 'org_id', '')::uuid;
  v_id uuid := nullif(v_row ->> 'id', '')::uuid;
  v_changes jsonb := '{}'::jsonb;
  v_key text;
begin
  if tg_table_name = 'organisations' then v_org := v_id; end if;
  if tg_op = 'UPDATE' then
    for v_key in select jsonb_object_keys(to_jsonb(new)) loop
      if v_key not in ('updated_at', 'token_hash') and (to_jsonb(new) -> v_key) is distinct from (to_jsonb(old) -> v_key) then
        v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object('from', to_jsonb(old) -> v_key, 'to', to_jsonb(new) -> v_key));
      end if;
    end loop;
    if v_changes = '{}'::jsonb then return new; end if;
  end if;
  if tg_op = 'DELETE' and not exists (select 1 from public.organisations where id = v_org) then
    return old; -- the organisation itself is being deleted
  end if;
  perform app.audit(v_org, tg_table_name || '.' || lower(tg_op), tg_table_name,
    case when v_id is null then nullif(v_row ->> 'business_id', '')::uuid else v_id end,
    case tg_op when 'UPDATE' then jsonb_build_object('changes', v_changes) else v_row - 'token_hash' end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['organisations', 'memberships', 'roles', 'access_grants', 'businesses', 'business_members', 'invitations'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function app.audit_row_change()', t || '_audit', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'plans', 'plan_entitlements', 'organisations', 'profiles', 'permissions', 'roles', 'role_permissions',
    'memberships', 'businesses', 'business_members', 'access_grants', 'invitations', 'audit_events',
    'usage_events', 'contacts', 'projects', 'deals', 'partnerships', 'kpis', 'kpi_values', 'risks', 'action_items'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Reference data: readable by any signed-in user, written only by migrations.
create policy plans_read on public.plans for select to authenticated using (status = 'active');
create policy plan_entitlements_read on public.plan_entitlements for select to authenticated using (true);
create policy permissions_read on public.permissions for select to authenticated using (true);
create policy roles_read on public.roles for select to authenticated using (org_id is null or app.is_member(org_id));
create policy role_permissions_read on public.role_permissions for select to authenticated
  using (exists (select 1 from public.roles r where r.id = role_id and (r.org_id is null or app.is_member(r.org_id))));

-- Organisations
create policy organisations_read on public.organisations for select to authenticated using (app.is_member(id));
create policy organisations_update on public.organisations for update to authenticated
  using (app.has_permission(id, 'org.admin')) with check (app.has_permission(id, 'org.admin'));

-- Profiles: your own, plus people you share an organisation with.
create policy profiles_read on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.memberships them
    where them.user_id = profiles.id and app.is_member(them.org_id)
  )
);
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Memberships: always see your own; members see colleagues; admins manage.
create policy memberships_read on public.memberships for select to authenticated
  using (user_id = auth.uid() or app.is_member(org_id));
create policy memberships_update on public.memberships for update to authenticated
  using (app.has_permission(org_id, 'members.manage') and user_id <> auth.uid())
  with check (app.has_permission(org_id, 'members.manage') and user_id <> auth.uid());
create policy memberships_delete on public.memberships for delete to authenticated
  using (app.has_permission(org_id, 'members.manage') and user_id <> auth.uid());

-- Businesses
create policy businesses_read on public.businesses for select to authenticated using (app.can_see_business(org_id, id));
create policy businesses_insert on public.businesses for insert to authenticated with check (app.has_permission(org_id, 'business.create'));
create policy businesses_update on public.businesses for update to authenticated
  using (app.can_edit_business(org_id, id)) with check (app.can_edit_business(org_id, id));
create policy businesses_delete on public.businesses for delete to authenticated using (app.has_permission(org_id, 'business.delete'));

create policy business_members_read on public.business_members for select to authenticated using (app.is_member(org_id));
create policy business_members_write on public.business_members for all to authenticated
  using (app.has_permission(org_id, 'members.manage')) with check (app.has_permission(org_id, 'members.manage'));

create policy access_grants_read on public.access_grants for select to authenticated using (
  app.has_permission(org_id, 'members.manage') or grantee_membership_id = app.current_membership(org_id)
);
create policy access_grants_write on public.access_grants for all to authenticated
  using (app.has_permission(org_id, 'members.manage')) with check (app.has_permission(org_id, 'members.manage'));

create policy invitations_read on public.invitations for select to authenticated using (app.has_permission(org_id, 'members.manage'));
create policy invitations_revoke on public.invitations for update to authenticated
  using (app.has_permission(org_id, 'members.manage')) with check (app.has_permission(org_id, 'members.manage'));

create policy audit_events_read on public.audit_events for select to authenticated using (app.has_permission(org_id, 'audit.read'));
create policy usage_events_read on public.usage_events for select to authenticated using (app.has_permission(org_id, 'org.admin'));

-- Business-scoped portfolio tables share one policy shape.
do $$
declare t text;
begin
  foreach t in array array['contacts', 'projects', 'deals', 'partnerships', 'kpis', 'kpi_values', 'risks'] loop
    execute format('create policy %I on public.%I for select to authenticated using (app.can_see_business(org_id, business_id))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (app.can_edit_business(org_id, business_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (app.can_edit_business(org_id, business_id)) with check (app.can_edit_business(org_id, business_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (app.can_edit_business(org_id, business_id))', t || '_delete', t);
  end loop;
end $$;

-- Agenda: business items follow the business; personal items belong to their creator and owner.
create or replace function app.can_see_action_item(p_org uuid, p_business uuid, p_created_by uuid, p_owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and (
    case when p_business is not null then app.can_see_business(p_org, p_business)
    else p_created_by = auth.uid() or (p_owner is not null and p_owner = app.current_membership(p_org)) end
  )
$$;
create policy action_items_read on public.action_items for select to authenticated
  using (app.can_see_action_item(org_id, business_id, created_by, owner_membership_id));
create policy action_items_insert on public.action_items for insert to authenticated with check (
  app.has_permission(org_id, 'agenda.manage') and created_by = auth.uid()
  and (business_id is null or app.can_edit_business(org_id, business_id))
);
create policy action_items_update on public.action_items for update to authenticated
  using (app.can_see_action_item(org_id, business_id, created_by, owner_membership_id) and app.has_permission(org_id, 'agenda.manage'))
  with check (app.has_permission(org_id, 'agenda.manage') and (business_id is null or app.can_edit_business(org_id, business_id)));
create policy action_items_delete on public.action_items for delete to authenticated
  using (created_by = auth.uid() and app.has_permission(org_id, 'agenda.manage'));

-- Table privileges: RLS decides rows; these decide which verbs exist at all.
-- Supabase's default privileges grant every table in public to anon and authenticated;
-- clear those so only the grants below apply (the column-level updates depend on this).
revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update, delete on public.businesses, public.business_members, public.access_grants,
  public.contacts, public.projects, public.deals, public.partnerships, public.kpis, public.kpi_values,
  public.risks, public.action_items to authenticated;
-- Column-level grants: tenants cannot change their own plan, status or invitation acceptance.
grant update (name, branding, settings) on public.organisations to authenticated;
grant update (full_name, timezone, avatar_url) on public.profiles to authenticated;
grant update (revoked_at) on public.invitations to authenticated;
grant update (role_id, status, title) on public.memberships to authenticated;
grant delete on public.memberships to authenticated;
grant execute on all functions in schema app to authenticated;
