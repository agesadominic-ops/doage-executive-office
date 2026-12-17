-- Morning briefing (7 AM in each person's time zone) and Friday team report (5 PM), sent by email from the
-- organisation's mailbox. Each person can turn them off under Settings > Profile. Nothing is sent when
-- there is nothing to report.

alter table public.outbound_emails drop constraint outbound_emails_kind_check;
alter table public.outbound_emails add constraint outbound_emails_kind_check check (kind in ('invitation', 'booking_received',
  'booking_confirmed', 'booking_declined', 'booking_cancelled', 'booking_request_host', 'booking_cancelled_host', 'booking_calendar_host',
  'meeting_invite', 'meeting_invite_cancelled', 'meeting_invite_host', 'issue_assigned', 'task_assigned', 'task_update', 'password_reset',
  'daily_briefing', 'weekly_report', 'request_submitted', 'request_decided'));

alter table public.profiles add column briefing_daily boolean not null default true;
alter table public.profiles add column report_weekly boolean not null default true;
grant update (briefing_daily, report_weekly) on public.profiles to authenticated;

-- Like app.has_permission, but for a given membership (scheduled jobs run without a signed-in user).
create or replace function app.membership_has_permission(p_membership uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    join public.role_permissions rp on rp.role_id = m.role_id
    join public.organisations o on o.id = m.org_id
    where m.id = p_membership and m.status = 'active' and o.status = 'active' and rp.permission_key = p_permission
  )
$$;

-- What one person needs to know this morning. Returns null when there is nothing.
create or replace function app.daily_briefing(p_membership uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid; v_user uuid; v_tz text; v_today date; v_name text;
  v_meetings jsonb; v_tasks jsonb; v_kpis jsonb; v_waiting jsonb := '[]'::jsonb; v_n integer;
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

  if jsonb_array_length(v_meetings) + jsonb_array_length(v_tasks) + jsonb_array_length(v_kpis) + jsonb_array_length(v_waiting) = 0 then
    return null;
  end if;
  return jsonb_build_object('name', v_name, 'date', to_char(v_today, 'FMDay FMDD FMMonth'), 'meetings', v_meetings,
    'tasks', v_tasks, 'kpis', v_kpis, 'waiting', v_waiting);
end $$;

-- The week for a company, for its owners and admins. Returns null for a company with nothing on.
create or replace function app.weekly_report(p_org uuid, p_tz text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := (now() at time zone p_tz)::date; v_people jsonb; v_slipping jsonb; v_kpis jsonb; v_done integer;
begin
  select coalesce(jsonb_agg(x order by (x ->> 'overdue')::int desc, x ->> 'name'), '[]'::jsonb) into v_people from (
    select jsonb_build_object(
      'name', coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1)),
      'done', (select count(*) from public.action_items a where a.owner_membership_id = m.id and a.status = 'done' and a.completed_at > now() - interval '7 days'),
      'open', (select count(*) from public.action_items a where a.owner_membership_id = m.id and a.status in ('open', 'in_progress', 'blocked')),
      'overdue', (select count(*) from public.action_items a where a.owner_membership_id = m.id and a.status in ('open', 'in_progress', 'blocked') and a.due_date < v_today),
      'figures', (select count(*) from public.strategy_kpi_entries e where e.org_id = p_org and e.entered_by = m.user_id and e.created_at > now() - interval '7 days')
    ) as x
    from public.memberships m join public.profiles p on p.id = m.user_id
    where m.org_id = p_org and m.status = 'active'
    limit 40
  ) s;
  select coalesce(jsonb_agg(jsonb_build_object('title', a.title, 'owner', coalesce(nullif(p.full_name, ''), a.owner_label, 'Unassigned'), 'due', a.due_date) order by a.due_date), '[]'::jsonb)
    into v_slipping
  from (select * from public.action_items a where a.org_id = p_org and a.status in ('open', 'in_progress', 'blocked') and a.due_date < v_today
        order by a.due_date limit 10) a
  left join public.memberships m on m.id = a.owner_membership_id
  left join public.profiles p on p.id = m.user_id;
  select jsonb_build_object(
    'on_track', count(*) filter (where k.status = 'on_track'), 'at_risk', count(*) filter (where k.status = 'at_risk'),
    'off_track', count(*) filter (where k.status = 'off_track'), 'no_data', count(*) filter (where k.status = 'no_data'))
    into v_kpis
  from public.strategy_kpis k join public.strategy_plans pl on pl.id = k.plan_id where k.org_id = p_org and pl.status = 'active';
  select coalesce(sum((x ->> 'done')::int + (x ->> 'open')::int + (x ->> 'figures')::int), 0) into v_done from jsonb_array_elements(v_people) x;
  if v_done = 0 and jsonb_array_length(v_slipping) = 0 and (v_kpis ->> 'on_track')::int + (v_kpis ->> 'at_risk')::int + (v_kpis ->> 'off_track')::int = 0 then
    return null;
  end if;
  return jsonb_build_object('week', 'Week ending ' || to_char(v_today, 'FMDD FMMonth YYYY'), 'people', v_people, 'slipping', v_slipping, 'kpis', v_kpis);
end $$;

-- Runs every hour: queues the briefing for people for whom it is now 7 AM, and on Fridays at 5 PM the team report.
create or replace function app.queue_briefings() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_payload jsonb; v_queued integer := 0; v_local timestamp;
begin
  for r in
    select m.id as membership_id, m.org_id, p.email, p.briefing_daily, p.report_weekly, coalesce(nullif(p.timezone, ''), 'Africa/Nairobi') as tz
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    join public.organisations o on o.id = m.org_id
    where m.status = 'active' and o.status = 'active' and p.email is not null
      and (p.briefing_daily or p.report_weekly)
  loop
    v_local := now() at time zone r.tz;
    if r.briefing_daily and extract(hour from v_local) = 7
       and not exists (select 1 from public.outbound_emails e where e.kind = 'daily_briefing' and e.related_id = r.membership_id
                       and e.created_at > now() - interval '20 hours') then
      v_payload := app.daily_briefing(r.membership_id);
      if v_payload is not null then
        perform app.enqueue_email(r.org_id, 'daily_briefing', r.email, v_payload, 'membership', r.membership_id);
        v_queued := v_queued + 1;
      end if;
    end if;
    if r.report_weekly and extract(isodow from v_local) = 5 and extract(hour from v_local) = 17
       and app.membership_has_permission(r.membership_id, 'members.manage')
       and not exists (select 1 from public.outbound_emails e where e.kind = 'weekly_report' and e.related_id = r.membership_id
                       and e.created_at > now() - interval '6 days') then
      v_payload := app.weekly_report(r.org_id, r.tz);
      if v_payload is not null then
        perform app.enqueue_email(r.org_id, 'weekly_report', r.email, v_payload, 'membership', r.membership_id);
        v_queued := v_queued + 1;
      end if;
    end if;
  end loop;
  return v_queued;
end $$;

-- Lets a person preview their own briefing in the app.
create or replace function public.my_briefing(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select app.daily_briefing(app.current_membership(p_org))
$$;

revoke all on function app.membership_has_permission(uuid, text), app.daily_briefing(uuid), app.weekly_report(uuid, text), app.queue_briefings() from public, anon, authenticated;
revoke all on function public.my_briefing(uuid) from public, anon;
grant execute on function public.my_briefing(uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'briefings';
    perform cron.schedule('briefings', '2 * * * *', 'select app.queue_briefings()');
  end if;
end $$;
