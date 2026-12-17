-- Private features. The founder's own tools (the AI Executive Committee and Decision Room, the AI management
-- team, the Opportunity Radar and business financials) are hidden from invited people unless they are given
-- access. Owners and executives always have them.

create table public.member_features (
  membership_id uuid not null references public.memberships (id) on delete cascade,
  org_id uuid not null references public.organisations (id) on delete cascade,
  feature text not null check (feature in ('committee', 'agents', 'radar', 'financials')),
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (membership_id, feature)
);
create index member_features_org on public.member_features (org_id);
alter table public.member_features enable row level security;
create policy member_features_read on public.member_features for select to authenticated
  using (app.is_member(org_id) and (membership_id = app.current_membership(org_id) or app.has_permission(org_id, 'members.manage')));
revoke all on public.member_features from anon, authenticated;
grant select on public.member_features to authenticated;

create or replace function app.has_feature(p_org uuid, p_feature text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and (
    app.has_permission(p_org, 'org.owner') or app.has_permission(p_org, 'decisions.approve')
    or exists (select 1 from public.member_features f where f.org_id = p_org and f.feature = p_feature
      and f.membership_id = app.current_membership(p_org)))
$$;
revoke all on function app.has_feature(uuid, text) from public, anon;
grant execute on function app.has_feature(uuid, text) to authenticated;

-- Give or take away one feature. Needs members.manage; nobody can change their own access.
create or replace function public.set_member_feature(p_membership uuid, p_feature text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.memberships where id = p_membership;
  if v_org is null or not app.has_permission(v_org, 'members.manage') then
    raise exception 'Only someone who manages the team can change access' using errcode = '42501';
  end if;
  if p_membership = app.current_membership(v_org) then
    raise exception 'You cannot change your own access' using errcode = '42501';
  end if;
  if p_feature not in ('committee', 'agents', 'radar', 'financials') then
    raise exception 'Unknown feature' using errcode = '22023';
  end if;
  if p_on then
    insert into public.member_features (membership_id, org_id, feature, granted_by) values (p_membership, v_org, p_feature, auth.uid())
    on conflict do nothing;
  else
    delete from public.member_features where membership_id = p_membership and feature = p_feature;
  end if;
  perform app.audit(v_org, case when p_on then 'access.feature_granted' else 'access.feature_revoked' end, 'membership', p_membership,
    jsonb_build_object('feature', p_feature));
end $$;
revoke all on function public.set_member_feature(uuid, text, boolean) from public, anon;
grant execute on function public.set_member_feature(uuid, text, boolean) to authenticated;

-- AI Executive Committee and Decision Room.
create or replace function app.can_see_decision(p_org uuid, p_raised_by uuid, p_business uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_feature(p_org, 'committee') and (p_raised_by = app.current_membership(p_org)
    or app.has_permission(p_org, 'decisions.approve')
    or (p_business is not null and app.can_see_business(p_org, p_business)))
$$;
drop policy decisions_insert on public.decisions;
create policy decisions_insert on public.decisions for insert to authenticated
  with check (raised_by = app.current_membership(org_id) and app.has_feature(org_id, 'committee')
    and (business_id is null or app.can_see_business(org_id, business_id)));

-- AI management team.
create or replace function app.can_see_agent_root(p_org uuid, p_business uuid, p_requested_by uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_feature(p_org, 'agents') and case when p_business is not null then app.can_see_business(p_org, p_business)
    else p_requested_by = auth.uid() or app.has_permission(p_org, 'agents.configure') end;
$$;
create or replace function app.can_task_agents(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_feature(p_org, 'agents') and (app.has_permission(p_org, 'agents.configure') or app.has_permission(p_org, 'agenda.manage'));
$$;
drop policy agents_read on public.agents;
create policy agents_read on public.agents for select to authenticated using (app.has_feature(org_id, 'agents'));

-- Opportunity Radar.
drop policy radar_signals_read on public.radar_signals;
create policy radar_signals_read on public.radar_signals for select to authenticated
  using (app.has_feature(org_id, 'radar') and app.can_see_radar_signal(org_id, source_type, source_id, business_id));

-- Business financials.
drop policy financials_read on public.financials;
create policy financials_read on public.financials for select to authenticated
  using (app.has_feature(org_id, 'financials') and app.can_see_business(org_id, business_id));
drop policy financials_insert on public.financials;
drop policy financials_update on public.financials;
drop policy financials_delete on public.financials;
create policy financials_insert on public.financials for insert to authenticated
  with check (app.has_feature(org_id, 'financials') and app.can_edit_business(org_id, business_id));
create policy financials_update on public.financials for update to authenticated
  using (app.has_feature(org_id, 'financials') and app.can_edit_business(org_id, business_id))
  with check (app.has_feature(org_id, 'financials') and app.can_edit_business(org_id, business_id));
create policy financials_delete on public.financials for delete to authenticated
  using (app.has_feature(org_id, 'financials') and app.can_edit_business(org_id, business_id));
