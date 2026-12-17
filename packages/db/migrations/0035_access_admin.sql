-- Access and administration.
-- 1. New companies that sign up wait for a platform administrator to approve them and choose their features.
-- 2. People can see every feature but ask for access to the private ones; their managers approve or decline.
-- 3. Once the year's targets are agreed they can be locked, and only the owner can change them after that.

-- Platform administrators -----------------------------------------------------------------------------------

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;

create or replace function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid())
$$;
revoke all on function app.is_platform_admin() from public, anon;
grant execute on function app.is_platform_admin() to authenticated;

create or replace function public.am_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$ select app.is_platform_admin() $$;
revoke all on function public.am_platform_admin() from public, anon;
grant execute on function public.am_platform_admin() to authenticated;

-- Companies waiting for approval -----------------------------------------------------------------------------

alter table public.organisations drop constraint organisations_status_check;
alter table public.organisations add constraint organisations_status_check
  check (status in ('pending', 'active', 'suspended', 'closed', 'declined'));
-- Features the company may use; null means all of them.
alter table public.organisations add column features text[];
alter table public.organisations add column reviewed_by uuid references auth.users (id) on delete set null;
alter table public.organisations add column reviewed_at timestamptz;

-- Memberships only count in an active company.
create or replace function app.current_membership(p_org uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id
  from public.memberships m
  join public.roles r on r.id = m.role_id
  join public.organisations o on o.id = m.org_id
  where m.org_id = p_org
    and m.user_id = auth.uid()
    and m.status = 'active'
    and o.status = 'active'
    and (not r.requires_mfa or app.session_aal() = 'aal2')
  limit 1
$$;

create or replace function app.has_permission(p_org uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.roles r on r.id = m.role_id
    join public.role_permissions rp on rp.role_id = m.role_id
    join public.organisations o on o.id = m.org_id
    where m.org_id = p_org
      and m.user_id = auth.uid()
      and m.status = 'active'
      and o.status = 'active'
      and (not r.requires_mfa or app.session_aal() = 'aal2')
      and rp.permission_key = p_permission
  )
$$;

-- Tell every platform administrator, in a company where they are an active member.
create or replace function app.notify_platform_admins(p_kind text, p_title text, p_body text, p_url text) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select distinct on (a.user_id) a.user_id, m.org_id
    from public.platform_admins a
    join public.memberships m on m.user_id = a.user_id and m.status = 'active'
    join public.organisations o on o.id = m.org_id and o.status = 'active'
    order by a.user_id, m.created_at
  loop
    perform app.notify(r.org_id, r.user_id, p_kind, p_title, p_body, p_url);
  end loop;
end $$;

-- A new company starts as pending, unless a platform administrator creates it.
create or replace function public.create_organisation(p_name text, p_slug text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_plan uuid;
  v_admin boolean := app.is_platform_admin();
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select id into v_plan from public.plans where key = 'executive_starter';
  insert into public.organisations (name, slug, plan_id, status)
  values (trim(p_name), lower(p_slug), v_plan, case when v_admin then 'active' else 'pending' end) returning id into v_org;
  insert into public.memberships (org_id, user_id, role_id) values (v_org, auth.uid(), app.role_id('owner'));
  if not v_admin then
    perform app.notify_platform_admins('access', 'New sign-up waiting: ' || trim(p_name),
      'A new company signed up and is waiting for your approval.', '/admin');
  end if;
  return v_org;
end $$;

-- The signed-in user's companies with their status, so a pending sign-up can be told to wait.
create or replace function public.my_organisations()
returns table (org_id uuid, name text, status text)
language sql stable security definer set search_path = '' as $$
  select o.id, o.name, o.status from public.memberships m join public.organisations o on o.id = m.org_id
  where m.user_id = auth.uid() and m.status = 'active' order by m.created_at
$$;
revoke all on function public.my_organisations() from public, anon;
grant execute on function public.my_organisations() to authenticated;

-- Every company, for the administration page.
create or replace function public.admin_organisations()
returns table (org_id uuid, name text, slug text, status text, features text[], created_at timestamptz, reviewed_at timestamptz,
  owner_name text, owner_email text, members integer, invitations_open integer, businesses integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then raise exception 'Only an administrator can see this' using errcode = '42501'; end if;
  return query
  select o.id, o.name, o.slug, o.status, o.features, o.created_at, o.reviewed_at,
    (select coalesce(p.full_name, u.email::text) from public.memberships m join public.roles r on r.id = m.role_id
       join auth.users u on u.id = m.user_id left join public.profiles p on p.id = m.user_id
       where m.org_id = o.id and r.key = 'owner' order by m.created_at limit 1),
    (select u.email::text from public.memberships m join public.roles r on r.id = m.role_id join auth.users u on u.id = m.user_id
       where m.org_id = o.id and r.key = 'owner' order by m.created_at limit 1),
    (select count(*)::integer from public.memberships m where m.org_id = o.id and m.status = 'active'),
    (select count(*)::integer from public.invitations i where i.org_id = o.id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()),
    (select count(*)::integer from public.businesses b where b.org_id = o.id and b.status <> 'archived')
  from public.organisations o
  order by (o.status = 'pending') desc, o.created_at desc;
end $$;
revoke all on function public.admin_organisations() from public, anon;
grant execute on function public.admin_organisations() to authenticated;

-- Approve, decline, suspend or reopen a company, and choose its features (null: all).
create or replace function public.admin_review_organisation(p_org uuid, p_status text, p_features text[] default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old text; v_owner uuid;
begin
  if not app.is_platform_admin() then raise exception 'Only an administrator can do this' using errcode = '42501'; end if;
  if p_status not in ('active', 'suspended', 'declined') then raise exception 'Unknown status' using errcode = '22023'; end if;
  if p_features is not null and exists (select 1 from unnest(p_features) f where f not in ('committee', 'agents', 'radar', 'financials')) then
    raise exception 'Unknown feature' using errcode = '22023';
  end if;
  select status into v_old from public.organisations where id = p_org for update;
  if v_old is null then raise exception 'Company not found' using errcode = '22023'; end if;
  update public.organisations set status = p_status, features = p_features, reviewed_by = auth.uid(), reviewed_at = now() where id = p_org;
  perform app.audit(p_org, 'organisation.reviewed', 'organisation', p_org,
    jsonb_build_object('from', v_old, 'to', p_status, 'features', to_jsonb(p_features)));
  if p_status = 'active' and v_old <> 'active' then
    select m.user_id into v_owner from public.memberships m join public.roles r on r.id = m.role_id
      where m.org_id = p_org and r.key = 'owner' order by m.created_at limit 1;
    perform app.notify(p_org, v_owner, 'access', 'Your office is ready', 'Your company has been approved. Welcome aboard.', '/today');
  end if;
end $$;
revoke all on function public.admin_review_organisation(uuid, text, text[]) from public, anon;
grant execute on function public.admin_review_organisation(uuid, text, text[]) to authenticated;

-- Features ---------------------------------------------------------------------------------------------------

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('matter', 'mail', 'task', 'issue', 'booking', 'decision', 'agent', 'meeting', 'strategy', 'access'));

-- A feature must be switched on for the company, and then given to the person (owners and executives have it).
create or replace function app.org_has_feature(p_org uuid, p_feature text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organisations o where o.id = p_org and (o.features is null or p_feature = any (o.features)))
$$;

create or replace function app.has_feature(p_org uuid, p_feature text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and app.org_has_feature(p_org, p_feature) and (
    app.has_permission(p_org, 'org.owner') or app.has_permission(p_org, 'decisions.approve')
    or exists (select 1 from public.member_features f where f.org_id = p_org and f.feature = p_feature
      and f.membership_id = app.current_membership(p_org)))
$$;

-- Asking for access.
create table public.feature_requests (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  membership_id uuid not null references public.memberships (id) on delete cascade,
  feature text not null check (feature in ('committee', 'agents', 'radar', 'financials')),
  note text check (note is null or length(note) <= 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index feature_requests_open on public.feature_requests (membership_id, feature) where status = 'pending';
create index feature_requests_org on public.feature_requests (org_id, status);
alter table public.feature_requests enable row level security;
create policy feature_requests_read on public.feature_requests for select to authenticated
  using (app.is_member(org_id) and (membership_id = app.current_membership(org_id) or app.has_permission(org_id, 'members.manage')));
revoke all on public.feature_requests from anon, authenticated;
grant select on public.feature_requests to authenticated;

create or replace function public.request_feature(p_org uuid, p_feature text, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_me uuid := app.current_membership(p_org); v_id uuid; v_name text; r record;
begin
  if v_me is null then raise exception 'Not a member' using errcode = '42501'; end if;
  if p_feature not in ('committee', 'agents', 'radar', 'financials') then raise exception 'Unknown feature' using errcode = '22023'; end if;
  if not app.org_has_feature(p_org, p_feature) then raise exception 'That feature is not part of your plan' using errcode = '42501'; end if;
  if app.has_feature(p_org, p_feature) then raise exception 'You already have access' using errcode = '22023'; end if;
  select id into v_id from public.feature_requests where membership_id = v_me and feature = p_feature and status = 'pending';
  if v_id is not null then return v_id; end if;
  insert into public.feature_requests (org_id, membership_id, feature, note) values (p_org, v_me, p_feature, nullif(trim(p_note), ''))
    returning id into v_id;
  select coalesce(p.full_name, u.email::text) into v_name from auth.users u left join public.profiles p on p.id = u.id where u.id = auth.uid();
  for r in
    select distinct m.user_id from public.memberships m join public.role_permissions rp on rp.role_id = m.role_id
    where m.org_id = p_org and m.status = 'active' and rp.permission_key = 'members.manage' and m.user_id <> auth.uid()
  loop
    perform app.notify(p_org, r.user_id, 'access', coalesce(v_name, 'Someone') || ' asked for access',
      'Open Team and access to approve or decline.', '/settings/team#requests');
  end loop;
  return v_id;
end $$;
revoke all on function public.request_feature(uuid, text, text) from public, anon;
grant execute on function public.request_feature(uuid, text, text) to authenticated;

create or replace function public.decide_feature_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.feature_requests; v_user uuid;
begin
  select * into r from public.feature_requests where id = p_request for update;
  if r.id is null or not app.has_permission(r.org_id, 'members.manage') then
    raise exception 'Only someone who manages the team can decide' using errcode = '42501';
  end if;
  if r.status <> 'pending' then raise exception 'Already decided' using errcode = '22023'; end if;
  if r.membership_id = app.current_membership(r.org_id) then raise exception 'You cannot approve your own request' using errcode = '42501'; end if;
  update public.feature_requests set status = case when p_approve then 'approved' else 'declined' end, decided_by = auth.uid(), decided_at = now()
    where id = p_request;
  if p_approve then
    insert into public.member_features (membership_id, org_id, feature, granted_by) values (r.membership_id, r.org_id, r.feature, auth.uid())
      on conflict do nothing;
  end if;
  perform app.audit(r.org_id, case when p_approve then 'access.request_approved' else 'access.request_declined' end, 'membership', r.membership_id,
    jsonb_build_object('feature', r.feature));
  select user_id into v_user from public.memberships where id = r.membership_id;
  perform app.notify(r.org_id, v_user, 'access',
    case when p_approve then 'Access granted' else 'Access request declined' end,
    case r.feature when 'committee' then 'AI Executive Committee and Decision Room' when 'agents' then 'AI management team'
      when 'radar' then 'Opportunity Radar' else 'Business financials' end,
    case when p_approve then case r.feature when 'committee' then '/decisions' when 'agents' then '/agents' when 'radar' then '/radar' else '/portfolio' end
      else '/today' end);
end $$;
revoke all on function public.decide_feature_request(uuid, boolean) from public, anon;
grant execute on function public.decide_feature_request(uuid, boolean) to authenticated;

-- Locking the year's targets ----------------------------------------------------------------------------------

alter table public.strategy_plans add column locked_at timestamptz;
alter table public.strategy_plans add column locked_by uuid references auth.users (id) on delete set null;

-- Goals, KPIs and monthly targets are open to change until the plan is locked; then only the owner may.
create or replace function app.plan_open(p_plan uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.strategy_plans p where p.id = p_plan
    and (p.locked_at is null or app.has_permission(p.org_id, 'org.owner')))
$$;

create or replace function app.can_edit_objective(p_objective uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive up as (
    select o.id, o.parent_id, o.owner_membership_id, o.org_id, o.plan_id from public.strategy_objectives o where o.id = p_objective
    union all
    select o.id, o.parent_id, o.owner_membership_id, o.org_id, o.plan_id from public.strategy_objectives o join up on o.id = up.parent_id
  )
  select coalesce((select app.plan_open(plan_id) from up limit 1), false) and (
    coalesce((select app.strategy_manager(org_id) from up limit 1), false)
    or exists (select 1 from up where up.owner_membership_id is not null and up.owner_membership_id = app.current_membership(up.org_id)))
$$;

drop policy strategy_objectives_insert on public.strategy_objectives;
create policy strategy_objectives_insert on public.strategy_objectives for insert to authenticated
  with check (app.can_see_plan(plan_id) and app.plan_open(plan_id) and created_by = auth.uid()
    and (app.strategy_manager(org_id) or (parent_id is not null and app.can_edit_objective(parent_id))));
drop policy strategy_objectives_delete on public.strategy_objectives;
create policy strategy_objectives_delete on public.strategy_objectives for delete to authenticated
  using (app.plan_open(plan_id) and (app.strategy_manager(org_id) or (parent_id is not null and app.can_edit_objective(parent_id))));
drop policy strategy_plans_update on public.strategy_plans;
create policy strategy_plans_update on public.strategy_plans for update to authenticated
  using (app.strategy_manager(org_id) and app.plan_open(id)) with check (app.strategy_manager(org_id));
drop policy strategy_plans_delete on public.strategy_plans;
create policy strategy_plans_delete on public.strategy_plans for delete to authenticated
  using (app.strategy_manager(org_id) and app.plan_open(id));
-- The lock itself is set only through set_plan_lock.
revoke update on public.strategy_plans from authenticated;
grant update (title, theme, status, business_id) on public.strategy_plans to authenticated;

create or replace function public.set_plan_lock(p_plan uuid, p_locked boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.strategy_plans where id = p_plan;
  if v_org is null or not app.has_permission(v_org, 'org.owner') then
    raise exception 'Only the owner can lock or unlock the targets' using errcode = '42501';
  end if;
  update public.strategy_plans set locked_at = case when p_locked then now() end, locked_by = case when p_locked then auth.uid() end
    where id = p_plan;
  perform app.audit(v_org, case when p_locked then 'strategy.locked' else 'strategy.unlocked' end, 'strategy_plan', p_plan, '{}'::jsonb);
end $$;
revoke all on function public.set_plan_lock(uuid, boolean) from public, anon;
grant execute on function public.set_plan_lock(uuid, boolean) to authenticated;
revoke all on function app.plan_open(uuid), app.org_has_feature(uuid, text), app.notify_platform_admins(text, text, text, text) from public, anon;
grant execute on function app.plan_open(uuid), app.org_has_feature(uuid, text) to authenticated;
