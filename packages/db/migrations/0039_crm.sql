-- Sales pipeline across all businesses. The contacts and deals tables (0002) gain an owner, a link from
-- deal to contact, a follow-up date that appears in the morning briefing, a close date, and a notes log.
-- Access stays as before: a business's contacts and deals follow that business (can_see / can_edit_business).

alter table public.contacts add column owner_membership_id uuid references public.memberships (id) on delete set null;

alter table public.deals add column contact_id uuid references public.contacts (id) on delete set null;
alter table public.deals add column owner_membership_id uuid references public.memberships (id) on delete set null;
alter table public.deals add column next_step_on date;
alter table public.deals add column lost_reason text check (lost_reason is null or length(lost_reason) <= 500);
alter table public.deals add column closed_at timestamptz;
create index deals_followup on public.deals (owner_membership_id, next_step_on) where stage not in ('won', 'lost');

-- A deal's contact must belong to the same business, and its owner to the same company.
create or replace function app.deal_checks() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.contact_id is not null and not exists (select 1 from public.contacts c where c.id = new.contact_id and c.business_id = new.business_id) then
    raise exception 'That contact belongs to another business' using errcode = '22023';
  end if;
  if new.owner_membership_id is not null and not exists (select 1 from public.memberships m where m.id = new.owner_membership_id and m.org_id = new.org_id) then
    raise exception 'That person is not in this company' using errcode = '22023';
  end if;
  -- Won or lost stamps the close date; reopening clears it.
  if new.stage in ('won', 'lost') and (tg_op = 'INSERT' or old.stage not in ('won', 'lost')) then new.closed_at := now(); end if;
  if new.stage not in ('won', 'lost') then new.closed_at := null; end if;
  return new;
end $$;
create trigger deals_checks before insert or update on public.deals for each row execute function app.deal_checks();

create or replace function app.contact_checks() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_membership_id is not null and not exists (select 1 from public.memberships m where m.id = new.owner_membership_id and m.org_id = new.org_id) then
    raise exception 'That person is not in this company' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger contacts_checks before insert or update on public.contacts for each row execute function app.contact_checks();
revoke all on function app.deal_checks(), app.contact_checks() from public, anon, authenticated;

create table public.deal_notes (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  deal_id uuid not null references public.deals (id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create index deal_notes_deal on public.deal_notes (deal_id, created_at desc);
alter table public.deal_notes enable row level security;
revoke all on public.deal_notes from anon, authenticated;
grant select, insert on public.deal_notes to authenticated;
create policy deal_notes_read on public.deal_notes for select to authenticated
  using (exists (select 1 from public.deals d where d.id = deal_id and d.org_id = deal_notes.org_id));
create policy deal_notes_insert on public.deal_notes for insert to authenticated
  with check (created_by = auth.uid() and exists (select 1 from public.deals d where d.id = deal_id and d.org_id = deal_notes.org_id
    and app.can_edit_business(d.org_id, d.business_id)));

-- Deals whose follow-up date has come, for the morning briefing.
create or replace function app.daily_briefing_followups(p_membership uuid, p_today date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('title', d.name, 'step', d.next_step, 'on', d.next_step_on, 'overdue', d.next_step_on < p_today) order by d.next_step_on), '[]'::jsonb)
  from (select * from public.deals d where d.owner_membership_id = p_membership and d.stage not in ('won', 'lost')
          and d.next_step_on <= p_today order by d.next_step_on limit 8) d
$$;
revoke all on function app.daily_briefing_followups(uuid, date) from public, anon, authenticated;

create or replace function app.daily_briefing(p_membership uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid; v_user uuid; v_tz text; v_today date; v_name text;
  v_meetings jsonb; v_tasks jsonb; v_kpis jsonb; v_followups jsonb; v_waiting jsonb := '[]'::jsonb; v_n integer;
begin
  select m.org_id, m.user_id, coalesce(nullif(p.timezone, ''), 'Africa/Nairobi'), coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1))
    into v_org, v_user, v_tz, v_name
  from public.memberships m join public.profiles p on p.id = m.user_id
  where m.id = p_membership and m.status = 'active';
  if v_org is null then return null; end if;
  v_today := (now() at time zone v_tz)::date;

  select coalesce(jsonb_agg(x order by x ->> 'time'), '[]'::jsonb) into v_meetings from (
    select jsonb_build_object('time', to_char(b.starts_at at time zone v_tz, 'HH24:MI'), 'title', b.meeting_name,
      'with', b.guest_name, 'pending', b.status = 'pending') as x
    from public.bookings b
    where b.org_id = v_org and b.host_membership_id = p_membership and b.status in ('pending', 'confirmed')
      and (b.starts_at at time zone v_tz)::date = v_today
    union all
    select jsonb_build_object('time', to_char(i.starts_at at time zone v_tz, 'HH24:MI'), 'title', i.title, 'with', null, 'pending', false)
    from public.meeting_invites i
    where i.org_id = v_org and i.host_membership_id = p_membership and i.status = 'scheduled'
      and (i.starts_at at time zone v_tz)::date = v_today
  ) s;

  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'due', t.due_date, 'overdue', t.due_date < v_today, 'priority', t.priority)
    order by t.due_date, t.priority desc), '[]'::jsonb) into v_tasks
  from (select * from public.action_items a
        where a.org_id = v_org and a.owner_type = 'human' and a.owner_membership_id = p_membership
          and a.status in ('open', 'in_progress', 'blocked') and a.due_date <= v_today
        order by a.due_date limit 10) t;

  -- Their own KPIs that are slipping; owners and admins see every slipping KPI in the company.
  select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'status', k.status) order by k.status desc, k.name), '[]'::jsonb) into v_kpis
  from (select k.* from public.strategy_kpis k join public.strategy_plans pl on pl.id = k.plan_id
        where k.org_id = v_org and pl.status = 'active' and k.status in ('at_risk', 'off_track')
          and (k.owner_membership_id = p_membership or app.membership_has_permission(p_membership, 'org.admin'))
        order by k.status desc limit 8) k;

  v_followups := app.daily_briefing_followups(p_membership, v_today);

  if app.membership_has_permission(p_membership, 'decisions.approve') then
    select count(*) into v_n from public.decisions d where d.org_id = v_org and d.status = 'in_review';
    if v_n > 0 then v_waiting := v_waiting || jsonb_build_object('label', 'Decisions waiting for you', 'count', v_n, 'url', '/decisions'); end if;
  end if;
  select count(*) into v_n from public.bookings b where b.org_id = v_org and b.host_membership_id = p_membership and b.status = 'pending' and b.starts_at > now();
  if v_n > 0 then v_waiting := v_waiting || jsonb_build_object('label', 'Meeting requests to confirm', 'count', v_n, 'url', '/booking'); end if;
  if app.membership_has_permission(p_membership, 'members.manage') then
    select count(*) into v_n from public.feature_requests f where f.org_id = v_org and f.status = 'pending';
    if v_n > 0 then v_waiting := v_waiting || jsonb_build_object('label', 'Access requests from your team', 'count', v_n, 'url', '/settings/team#requests'); end if;
  end if;
  if exists (select 1 from public.platform_admins a where a.user_id = v_user) then
    select count(*) into v_n from public.organisations o where o.status = 'pending';
    if v_n > 0 then v_waiting := v_waiting || jsonb_build_object('label', 'Company sign-ups to approve', 'count', v_n, 'url', '/admin'); end if;
  end if;

  if jsonb_array_length(v_meetings) + jsonb_array_length(v_tasks) + jsonb_array_length(v_kpis) + jsonb_array_length(v_waiting) + jsonb_array_length(v_followups) = 0 then
    return null;
  end if;
  return jsonb_build_object('name', v_name, 'date', to_char(v_today, 'FMDay FMDD FMMonth'), 'meetings', v_meetings,
    'tasks', v_tasks, 'kpis', v_kpis, 'waiting', v_waiting, 'followups', v_followups);
end $$;
