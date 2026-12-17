-- Annual strategy: one plan a year, cascading from the board to the CEO, the executive committee and each
-- person, with KPIs that people update as often as they like (daily, weekly or monthly). Numbers roll up
-- into months, quarters and the year, and owners are warned when a KPI falls behind its target.

create table public.strategy_plans (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  year integer not null check (year between 2000 and 2100),
  title text not null check (length(trim(title)) between 2 and 200),
  theme text check (theme is null or length(theme) <= 4000),
  status text not null default 'active' check (status in ('draft', 'active', 'closed')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);
create index strategy_plans_org on public.strategy_plans (org_id, year desc);

create table public.strategy_objectives (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  plan_id uuid not null,
  parent_id uuid references public.strategy_objectives (id) on delete cascade,
  level text not null check (level in ('board', 'ceo', 'exco', 'department', 'individual')),
  title text not null check (length(trim(title)) between 2 and 300),
  description text check (description is null or length(description) <= 4000),
  owner_membership_id uuid references public.memberships (id) on delete set null,
  weight numeric not null default 1 check (weight > 0 and weight <= 100),
  position integer not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, plan_id) references public.strategy_plans (org_id, id) on delete cascade
);
create index strategy_objectives_plan on public.strategy_objectives (plan_id, parent_id, position);
create index strategy_objectives_owner on public.strategy_objectives (owner_membership_id);

create table public.strategy_kpis (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  plan_id uuid not null,
  objective_id uuid not null references public.strategy_objectives (id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 200),
  unit text not null default 'number' check (unit in ('number', 'currency', 'percent')),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  -- up: more is better (sales); down: less is better (costs, complaints).
  direction text not null default 'up' check (direction in ('up', 'down')),
  -- sum: monthly figures add up (revenue); average: a rate (satisfaction); last: a level (headcount).
  aggregation text not null default 'sum' check (aggregation in ('sum', 'average', 'last')),
  baseline numeric not null default 0,
  annual_target numeric not null,
  frequency text not null default 'monthly' check (frequency in ('daily', 'weekly', 'monthly')),
  owner_membership_id uuid references public.memberships (id) on delete set null,
  status text not null default 'no_data' check (status in ('no_data', 'on_track', 'at_risk', 'off_track')),
  status_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, plan_id) references public.strategy_plans (org_id, id) on delete cascade
);
create index strategy_kpis_objective on public.strategy_kpis (objective_id);
create index strategy_kpis_plan on public.strategy_kpis (plan_id);

-- Optional month-by-month targets; without them the year's target is spread evenly (see strategy_kpi_months).
create table public.strategy_kpi_targets (
  kpi_id uuid not null references public.strategy_kpis (id) on delete cascade,
  org_id uuid not null references public.organisations (id) on delete cascade,
  month integer not null check (month between 1 and 12),
  target numeric not null,
  primary key (kpi_id, month)
);

create table public.strategy_kpi_entries (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  kpi_id uuid not null references public.strategy_kpis (id) on delete cascade,
  entry_date date not null,
  value numeric not null,
  note text check (note is null or length(note) <= 1000),
  entered_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index strategy_kpi_entries_kpi on public.strategy_kpi_entries (kpi_id, entry_date);

create trigger strategy_plans_touch before update on public.strategy_plans for each row execute function app.touch_updated_at();
create trigger strategy_objectives_touch before update on public.strategy_objectives for each row execute function app.touch_updated_at();
create trigger strategy_kpis_touch before update on public.strategy_kpis for each row execute function app.touch_updated_at();

-- Access ---------------------------------------------------------------------------------------------------

-- Owners, admins and executives shape the plan.
create or replace function app.strategy_manager(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_org, 'decisions.approve') or app.has_permission(p_org, 'org.admin')
$$;

-- Everyone in the organisation sees the group plan; a business's plan is seen by those who see the business.
create or replace function app.can_see_plan(p_plan uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.strategy_plans p where p.id = p_plan and app.is_member(p.org_id)
    and (p.business_id is null or app.can_see_business(p.org_id, p.business_id)))
$$;

-- A goal can be changed by a manager, by its owner, or by the owner of any goal above it,
-- so each level cascades its own goals down to the people below.
create or replace function app.can_edit_objective(p_objective uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive up as (
    select o.id, o.parent_id, o.owner_membership_id, o.org_id from public.strategy_objectives o where o.id = p_objective
    union all
    select o.id, o.parent_id, o.owner_membership_id, o.org_id from public.strategy_objectives o join up on o.id = up.parent_id
  )
  select coalesce((select app.strategy_manager(org_id) from up limit 1), false)
    or exists (select 1 from up where up.owner_membership_id is not null and up.owner_membership_id = app.current_membership(up.org_id))
$$;

-- Figures can be added by the KPI's owner and by anyone who can change its goal.
create or replace function app.can_enter_kpi(p_kpi uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.strategy_kpis k where k.id = p_kpi and app.can_see_plan(k.plan_id)
    and ((k.owner_membership_id is not null and k.owner_membership_id = app.current_membership(k.org_id)) or app.can_edit_objective(k.objective_id)))
$$;

alter table public.strategy_plans enable row level security;
alter table public.strategy_objectives enable row level security;
alter table public.strategy_kpis enable row level security;
alter table public.strategy_kpi_targets enable row level security;
alter table public.strategy_kpi_entries enable row level security;

create policy strategy_plans_read on public.strategy_plans for select to authenticated
  using (app.is_member(org_id) and (business_id is null or app.can_see_business(org_id, business_id)));
create policy strategy_plans_insert on public.strategy_plans for insert to authenticated
  with check (app.strategy_manager(org_id) and created_by = auth.uid()
    and (business_id is null or app.can_see_business(org_id, business_id)));
create policy strategy_plans_update on public.strategy_plans for update to authenticated
  using (app.strategy_manager(org_id)) with check (app.strategy_manager(org_id));
create policy strategy_plans_delete on public.strategy_plans for delete to authenticated using (app.strategy_manager(org_id));

create policy strategy_objectives_read on public.strategy_objectives for select to authenticated using (app.can_see_plan(plan_id));
create policy strategy_objectives_insert on public.strategy_objectives for insert to authenticated
  with check (app.can_see_plan(plan_id) and created_by = auth.uid()
    and (app.strategy_manager(org_id) or (parent_id is not null and app.can_edit_objective(parent_id))));
create policy strategy_objectives_update on public.strategy_objectives for update to authenticated
  using (app.can_edit_objective(id)) with check (app.can_see_plan(plan_id)
    and (app.strategy_manager(org_id) or (parent_id is not null and app.can_edit_objective(parent_id))));
create policy strategy_objectives_delete on public.strategy_objectives for delete to authenticated
  using (app.strategy_manager(org_id) or (parent_id is not null and app.can_edit_objective(parent_id)));

create policy strategy_kpis_read on public.strategy_kpis for select to authenticated using (app.can_see_plan(plan_id));
create policy strategy_kpis_insert on public.strategy_kpis for insert to authenticated
  with check (app.can_edit_objective(objective_id) and created_by = auth.uid()
    and plan_id = (select o.plan_id from public.strategy_objectives o where o.id = objective_id));
create policy strategy_kpis_update on public.strategy_kpis for update to authenticated
  using (app.can_edit_objective(objective_id)) with check (app.can_edit_objective(objective_id));
create policy strategy_kpis_delete on public.strategy_kpis for delete to authenticated using (app.can_edit_objective(objective_id));

create policy strategy_kpi_targets_read on public.strategy_kpi_targets for select to authenticated
  using (exists (select 1 from public.strategy_kpis k where k.id = kpi_id));
create policy strategy_kpi_targets_write on public.strategy_kpi_targets for all to authenticated
  using (exists (select 1 from public.strategy_kpis k where k.id = kpi_id and app.can_edit_objective(k.objective_id)))
  with check (exists (select 1 from public.strategy_kpis k where k.id = kpi_id and k.org_id = org_id and app.can_edit_objective(k.objective_id)));

create policy strategy_kpi_entries_read on public.strategy_kpi_entries for select to authenticated
  using (exists (select 1 from public.strategy_kpis k where k.id = kpi_id));
create policy strategy_kpi_entries_insert on public.strategy_kpi_entries for insert to authenticated
  with check (entered_by = auth.uid() and app.can_enter_kpi(kpi_id)
    and org_id = (select k.org_id from public.strategy_kpis k where k.id = kpi_id));
create policy strategy_kpi_entries_delete on public.strategy_kpi_entries for delete to authenticated
  using (entered_by = auth.uid() or exists (select 1 from public.strategy_kpis k where k.id = kpi_id and app.can_edit_objective(k.objective_id)));

revoke all on public.strategy_plans, public.strategy_objectives, public.strategy_kpis, public.strategy_kpi_targets,
  public.strategy_kpi_entries from anon, authenticated;
grant select, insert, update, delete on public.strategy_plans, public.strategy_objectives, public.strategy_kpi_targets to authenticated;
grant select, insert, delete on public.strategy_kpi_entries to authenticated;
grant select, delete on public.strategy_kpis to authenticated;
-- Status is worked out by the daily check, never typed in.
grant insert (org_id, plan_id, objective_id, name, unit, currency, direction, aggregation, baseline, annual_target, frequency,
  owner_membership_id, created_by) on public.strategy_kpis to authenticated;
grant update (name, unit, currency, direction, aggregation, baseline, annual_target, frequency, owner_membership_id)
  on public.strategy_kpis to authenticated;

-- Roll-ups -------------------------------------------------------------------------------------------------

-- Each KPI's twelve months: the target and what was achieved. Runs with the caller's rights.
create or replace function public.strategy_kpi_months(p_plan uuid)
returns table (kpi_id uuid, month integer, target numeric, actual numeric, entries integer)
language sql stable security invoker set search_path = '' as $$
  select k.id, m.month,
    coalesce(t.target, case k.aggregation
      when 'sum' then k.annual_target / 12
      when 'average' then k.annual_target
      else k.baseline + (k.annual_target - k.baseline) * m.month / 12 end),
    case k.aggregation
      when 'sum' then sum(e.value)
      when 'average' then avg(e.value)
      else (array_agg(e.value order by e.entry_date desc, e.created_at desc))[1] end,
    count(e.id)::integer
  from public.strategy_kpis k
  join public.strategy_plans p on p.id = k.plan_id
  cross join generate_series(1, 12) as m(month)
  left join public.strategy_kpi_targets t on t.kpi_id = k.id and t.month = m.month
  left join public.strategy_kpi_entries e on e.kpi_id = k.id
    and e.entry_date >= make_date(p.year, m.month, 1) and e.entry_date < make_date(p.year, m.month, 1) + interval '1 month'
  where k.plan_id = p_plan
  group by k.id, m.month, t.target
$$;
grant execute on function public.strategy_kpi_months(uuid) to authenticated;

-- The year so far for each KPI, as of a date: target, achieved, % of target and status.
-- The current month's target counts in proportion to the days gone (for figures that add up).
create or replace function public.strategy_kpi_progress(p_plan uuid, p_as_of date default current_date)
returns table (kpi_id uuid, ytd_target numeric, ytd_actual numeric, ratio numeric, status text)
language sql stable security invoker set search_path = '' as $$
  with p as (select year from public.strategy_plans where id = p_plan),
  upto as (
    select case when (select year from p) < extract(year from p_as_of) then 12
                when (select year from p) > extract(year from p_as_of) then 0
                else extract(month from p_as_of)::integer end as m,
      case when (select year from p) = extract(year from p_as_of)
        then extract(day from p_as_of) / extract(day from (date_trunc('month', p_as_of) + interval '1 month - 1 day'))
        else 1 end as part
  ),
  months as (select * from public.strategy_kpi_months(p_plan)),
  agg as (
    select k.id, k.aggregation, k.direction,
      case k.aggregation
        when 'sum' then sum(case when mo.month < u.m then mo.target when mo.month = u.m then mo.target * u.part else 0 end)
        when 'average' then avg(mo.target) filter (where mo.month <= u.m)
        else max(mo.target) filter (where mo.month = greatest(u.m, 1)) end as target,
      case k.aggregation
        when 'sum' then sum(mo.actual) filter (where mo.month <= u.m)
        when 'average' then avg(mo.actual) filter (where mo.month <= u.m and mo.actual is not null)
        else (array_agg(mo.actual order by mo.month desc) filter (where mo.month <= u.m and mo.actual is not null))[1] end as actual,
      sum(mo.entries) filter (where mo.month <= u.m) as n
    from public.strategy_kpis k join months mo on mo.kpi_id = k.id cross join upto u
    where k.plan_id = p_plan
    group by k.id, k.aggregation, k.direction, u.m, u.part
  )
  select id, round(target, 4), round(actual, 4), r.ratio,
    case when coalesce(n, 0) = 0 or r.ratio is null then 'no_data'
         when r.ratio >= 0.95 then 'on_track' when r.ratio >= 0.8 then 'at_risk' else 'off_track' end
  from agg cross join lateral (select case
    when actual is null or target is null then null
    when direction = 'up' then case when target = 0 then case when actual >= 0 then 1 else 0 end else round(actual / target, 4) end
    else case when actual <= 0 then 1 when target <= 0 then 0 else round(target / actual, 4) end end as ratio) r
$$;
grant execute on function public.strategy_kpi_progress(uuid, date) to authenticated;

-- Warnings ---------------------------------------------------------------------------------------------------

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('matter', 'mail', 'task', 'issue', 'booking', 'decision', 'agent', 'meeting', 'strategy'));

-- Sets a KPI's status and, when it slips or recovers, tells its owner, its goal's owner and the plan's author.
create or replace function app.strategy_set_status(p_kpi uuid, p_status text, p_ratio numeric) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r record; v_label text;
begin
  select k.id, k.org_id, k.name, k.status as old_status, k.owner_membership_id, o.owner_membership_id as objective_owner,
    p.created_by, p.id as plan_id
  into r from public.strategy_kpis k
  join public.strategy_objectives o on o.id = k.objective_id
  join public.strategy_plans p on p.id = k.plan_id
  where k.id = p_kpi;
  if not found or r.old_status is not distinct from p_status then return false; end if;
  update public.strategy_kpis set status = p_status, status_at = now() where id = p_kpi;
  v_label := case p_status
    when 'off_track' then 'Behind target: '
    when 'at_risk' then 'Slipping: '
    when 'on_track' then case when r.old_status in ('at_risk', 'off_track') then 'Back on track: ' end end;
  if v_label is not null then
    perform app.notify(r.org_id, u, 'strategy', v_label || r.name,
      'At ' || round(coalesce(p_ratio, 0) * 100) || '% of the target for the year so far.', '/strategy/' || r.plan_id)
    from unnest(array_remove(array[app.member_user(r.owner_membership_id), app.member_user(r.objective_owner), r.created_by], null)) u
    group by u;
  end if;
  return true;
end $$;

-- Runs daily. Brings every KPI's status up to date (alerting on changes); early in a month it reminds
-- owners who have not entered last month's figure.
create or replace function app.strategy_check(p_as_of date default current_date) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_n integer := 0;
begin
  for r in
    select k.id, k.org_id, k.name, k.owner_membership_id, p.id as plan_id, pr.status, pr.ratio
    from public.strategy_plans p
    join public.strategy_kpis k on k.plan_id = p.id
    cross join lateral public.strategy_kpi_progress(p.id, p_as_of) pr
    where p.status = 'active' and p.year = extract(year from p_as_of) and pr.kpi_id = k.id
  loop
    if app.strategy_set_status(r.id, r.status, r.ratio) then v_n := v_n + 1; end if;
    -- Days 1 to 3: a reminder for KPIs with nothing entered for last month.
    if extract(day from p_as_of) <= 3 and extract(month from p_as_of) > 1 and r.owner_membership_id is not null and not exists (
        select 1 from public.strategy_kpi_entries e where e.kpi_id = r.id
          and e.entry_date >= date_trunc('month', p_as_of) - interval '1 month' and e.entry_date < date_trunc('month', p_as_of)) then
      perform app.notify(r.org_id, app.member_user(r.owner_membership_id), 'strategy', 'Add last month''s figure: ' || r.name,
        'No figure was entered for ' || to_char(p_as_of - interval '1 month', 'FMMonth') || '.', '/strategy/' || r.plan_id);
    end if;
  end loop;
  return v_n;
end $$;

-- After each new or removed figure, recheck that KPI straight away so its status (and any alert) is current.
create or replace function app.strategy_entry_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_kpi uuid := coalesce(new.kpi_id, old.kpi_id); r record;
begin
  select pr.status, pr.ratio into r from public.strategy_kpis k
    cross join lateral public.strategy_kpi_progress(k.plan_id, current_date) pr where k.id = v_kpi and pr.kpi_id = v_kpi;
  if found then perform app.strategy_set_status(v_kpi, r.status, r.ratio); end if;
  return null;
end $$;
create trigger strategy_kpi_entries_changed after insert or delete on public.strategy_kpi_entries
  for each row execute function app.strategy_entry_changed();

revoke all on function app.strategy_check(date), app.strategy_entry_changed(), app.strategy_set_status(uuid, text, numeric), app.strategy_manager(uuid), app.can_see_plan(uuid),
  app.can_edit_objective(uuid), app.can_enter_kpi(uuid) from public, anon;
grant execute on function app.strategy_manager(uuid), app.can_see_plan(uuid), app.can_edit_objective(uuid), app.can_enter_kpi(uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'strategy-check';
    -- 05:30 UTC is 08:30 in Nairobi.
    perform cron.schedule('strategy-check', '30 5 * * *', 'select app.strategy_check()');
  end if;
end $$;
