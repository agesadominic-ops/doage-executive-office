-- Opportunity Radar and Early Warning System.
-- Signals come from two places:
--   * rules: app.refresh_radar(org) scans the organisation's own records (matters, commitments, agenda,
--     projects, deals, financials, risks, document dates) every hour and keeps one signal per finding.
--     A rule signal clears itself when its cause goes away, and comes back if the cause returns.
--   * the Executive Assistant's scheduled review: app.record_radar_signal(org, signal) for what only reading
--     can find (a partnership opening, an unpaid invoice or a complaint in an email).
-- Every signal explains its source, importance, potential impact and recommended action.
-- A person can see a signal only if they can see the record it came from.

create table public.radar_signals (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  kind text not null check (kind in ('opportunity', 'warning')),
  category text not null check (category in (
    -- warnings
    'overdue_matter', 'unanswered_email', 'missed_follow_up', 'overdue_commitment', 'overdue_task', 'delayed_project',
    'stalled_deal', 'declining_pipeline', 'unpaid_invoice', 'contract_deadline', 'budget_overrun', 'customer_complaint',
    'high_risk',
    -- opportunities
    'partnership', 'distribution', 'new_market', 'investor', 'customer', 'acquisition', 'commercial', 'closing_deal')),
  title text not null check (length(trim(title)) between 3 and 300),
  detail text not null check (length(detail) between 1 and 2000),
  impact text not null check (length(impact) between 1 and 1000),
  recommended_action text not null check (length(recommended_action) between 1 and 1000),
  importance text not null default 'medium' check (importance in ('low', 'medium', 'high', 'critical')),
  source_type text not null default 'none' check (source_type in
    ('matter', 'commitment', 'action_item', 'project', 'deal', 'business', 'risk', 'document', 'none')),
  source_id uuid,
  relevant_date date,
  detected_by text not null check (detected_by in ('rules', 'ai')),
  dedupe_key text not null check (length(dedupe_key) between 3 and 300),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'actioned', 'dismissed', 'cleared')),
  status_changed_by uuid references auth.users (id),
  status_changed_at timestamptz,
  action_item_id uuid references public.action_items (id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, dedupe_key),
  check ((source_type = 'none') = (source_id is null)),
  check ((kind = 'opportunity') = (category in ('partnership', 'distribution', 'new_market', 'investor', 'customer', 'acquisition', 'commercial', 'closing_deal'))),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);
create index radar_signals_open on public.radar_signals (org_id, status, kind, last_seen_at desc);
create trigger radar_signals_touch before update on public.radar_signals for each row execute function app.touch_updated_at();

-- Visibility follows the record the signal came from.
create or replace function app.can_see_radar_signal(p_org uuid, p_source_type text, p_source uuid, p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and case p_source_type
    when 'matter' then exists (select 1 from public.matters m where m.id = p_source and m.org_id = p_org
      and app.can_see_matter(m.org_id, m.account_id, m.business_id, m.owner_membership_id, m.delegated_to_membership_id))
    when 'commitment' then exists (select 1 from public.commitments c where c.id = p_source and c.org_id = p_org
      and app.can_see_commitment(c.org_id, c.matter_id, c.business_id, c.owner_membership_id))
    when 'action_item' then exists (select 1 from public.action_items a where a.id = p_source and a.org_id = p_org
      and app.can_see_action_item(a.org_id, a.business_id, a.created_by, a.owner_membership_id))
    when 'document' then exists (select 1 from public.documents d where d.id = p_source and d.org_id = p_org
      and app.can_see_knowledge(d.org_id, d.business_id, d.visibility, d.uploaded_by))
    when 'project' then exists (select 1 from public.projects x where x.id = p_source and x.org_id = p_org and app.can_see_business(x.org_id, x.business_id))
    when 'deal' then exists (select 1 from public.deals x where x.id = p_source and x.org_id = p_org and app.can_see_business(x.org_id, x.business_id))
    when 'risk' then exists (select 1 from public.risks x where x.id = p_source and x.org_id = p_org and app.can_see_business(x.org_id, x.business_id))
    when 'business' then app.can_see_business(p_org, p_source)
    else case when p_business is not null then app.can_see_business(p_org, p_business)
              else app.has_permission(p_org, 'business.view_all') end
  end
$$;
revoke all on function app.can_see_radar_signal(uuid, text, uuid, uuid) from public, anon;
grant execute on function app.can_see_radar_signal(uuid, text, uuid, uuid) to authenticated;

alter table public.radar_signals enable row level security;
create policy radar_signals_read on public.radar_signals for select to authenticated
  using (app.can_see_radar_signal(org_id, source_type, source_id, business_id));
revoke all on public.radar_signals from anon, authenticated;
grant select on public.radar_signals to authenticated;

-- The rules. Returns how many findings are current.
create or replace function app.refresh_radar(p_org uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_run timestamptz := now(); v_count integer;
begin
  with found as (
    -- Pending matters past their due date.
    select m.business_id, 'warning' as kind, 'overdue_matter' as category,
      'Overdue: ' || m.title as title,
      'Pending matter due ' || to_char(m.due_date, 'DD Mon YYYY')
        || coalesce(' with ' || coalesce(m.counterpart_name, m.counterpart_address), '') || '. Status: '
        || replace(m.status, '_', ' ') || '.' as detail,
      'The agreed date has passed, so the other side may be waiting on you or the matter may slip further.' as impact,
      'Open the matter, act on it or agree a new date, and update its status.' as recommended_action,
      case when m.due_date < current_date - 14 then 'critical' when m.due_date < current_date - 3 then 'high' else 'medium' end as importance,
      'matter' as source_type, m.id as source_id, m.due_date as relevant_date, 'overdue_matter:' || m.id as dedupe_key
    from public.matters m
    where m.org_id = p_org and m.status not in ('resolved', 'closed') and m.due_date < current_date
    union all
    -- Emails that need a reply and have waited three days or more.
    select m.business_id, 'warning', 'unanswered_email',
      'No reply yet: ' || m.title,
      coalesce(coalesce(m.counterpart_name, m.counterpart_address) || ' has', 'This thread has') || ' been waiting '
        || extract(day from v_run - m.last_activity_at)::int || ' days for your response.',
      'Long silences can cost goodwill or an opportunity with this contact.',
      'Reply, delegate it, or mark the matter as no longer needing a response.',
      case when m.last_activity_at < v_run - interval '7 days' then 'high' else 'medium' end,
      'matter', m.id, m.last_activity_at::date, 'unanswered_email:' || m.id
    from public.matters m
    where m.org_id = p_org and m.status in ('new', 'awaiting_my_response')
      and m.last_activity_at < v_run - interval '3 days' and (m.due_date is null or m.due_date >= current_date)
    union all
    -- Waiting on someone else for more than a week.
    select m.business_id, 'warning', 'missed_follow_up',
      'Follow up: ' || m.title,
      'You have been waiting ' || extract(day from v_run - m.last_activity_at)::int || ' days for '
        || coalesce(coalesce(m.counterpart_name, m.counterpart_address), 'the other side') || ' to respond.',
      'Without a nudge this matter may stall.',
      'Send a short follow-up, or change the status if it is no longer needed.',
      'medium', 'matter', m.id, m.last_activity_at::date, 'missed_follow_up:' || m.id
    from public.matters m
    where m.org_id = p_org and m.status = 'awaiting_external_response' and m.last_activity_at < v_run - interval '7 days'
      and (m.due_date is null or m.due_date >= current_date)
    union all
    -- Promises past their date: yours, and those owed to you.
    select c.business_id, 'warning',
      case when c.direction = 'mine' then 'overdue_commitment' else 'missed_follow_up' end,
      case when c.direction = 'mine' then 'Promise overdue: ' else 'Owed to you: ' end || left(c.description, 250),
      case when c.direction = 'mine' then 'You promised this' else coalesce(c.counterpart, 'Someone') || ' promised this' end
        || coalesce(case when c.direction = 'mine' then ' to ' || c.counterpart end, '')
        || ' by ' || to_char(c.due_date, 'DD Mon YYYY') || '.',
      case when c.direction = 'mine' then 'A missed promise can damage trust with the person you made it to.'
           else 'Work that depends on this may be held up.' end,
      case when c.direction = 'mine' then 'Deliver it, or tell them when it will be done and update the date.'
           else 'Ask for an update, then record the new date.' end,
      case when c.direction = 'mine' then 'high' else 'medium' end,
      'commitment', c.id, c.due_date, 'commitment:' || c.id
    from public.commitments c
    where c.org_id = p_org and c.status = 'open' and c.due_date < current_date
    union all
    -- Agenda items past their due date.
    select a.business_id, 'warning', 'overdue_task',
      'Overdue task: ' || a.title,
      'Due ' || to_char(a.due_date, 'DD Mon YYYY') || coalesce(', owner ' || a.owner_label, '') || '. Status: ' || replace(a.status, '_', ' ') || '.',
      'Tasks that slip can hold up the work and people that depend on them.',
      'Finish it, hand it to someone, or set a realistic new date.',
      case a.priority when 'critical' then 'critical' when 'high' then 'high' else 'medium' end,
      'action_item', a.id, a.due_date, 'overdue_task:' || a.id
    from public.action_items a
    where a.org_id = p_org and a.status in ('open', 'in_progress', 'blocked') and a.due_date < current_date
    union all
    -- Projects late or marked at risk.
    select p.business_id, 'warning', 'delayed_project',
      case when p.status = 'at_risk' then 'Project at risk: ' else 'Project late: ' end || p.name,
      case when p.due_date < current_date then 'Due ' || to_char(p.due_date, 'DD Mon YYYY') || ' and not completed.'
           else 'Marked at risk.' end || coalesce(' Owner: ' || p.owner_name || '.', ''),
      'Delivery dates, customers or partners may be affected.',
      'Check with the owner, agree a recovery plan and update the project.',
      case when p.due_date < current_date - 30 then 'critical' else 'high' end,
      'project', p.id, p.due_date, 'delayed_project:' || p.id
    from public.projects p
    where p.org_id = p_org and p.status not in ('completed', 'cancelled')
      and (p.due_date < current_date or p.status = 'at_risk')
    union all
    -- Deals past their close date or untouched for a month.
    select d.business_id, 'warning', 'stalled_deal',
      'Deal stalled: ' || d.name,
      case when d.expected_close < current_date then 'Expected to close ' || to_char(d.expected_close, 'DD Mon YYYY')
           else 'No change for ' || extract(day from v_run - d.updated_at)::int || ' days' end
        || ', still at ' || d.stage || coalesce(' with ' || d.counterparty, '')
        || coalesce(', worth ' || d.currency || ' ' || to_char(d.value_amount, 'FM999,999,999,990'), '') || '.',
      'Revenue you are counting on may not arrive when expected.',
      coalesce('Next step on record: ' || d.next_step || '. ', '') || 'Move the deal forward or update its stage and close date.',
      case when d.stage in ('proposal', 'negotiation') then 'high' else 'medium' end,
      'deal', d.id, d.expected_close, 'stalled_deal:' || d.id
    from public.deals d
    where d.org_id = p_org and d.stage not in ('won', 'lost')
      and (d.expected_close < current_date or d.updated_at < v_run - interval '30 days')
    union all
    -- Opportunity: deals that could close in the next two weeks.
    select d.business_id, 'opportunity', 'closing_deal',
      'Close soon: ' || d.name,
      'At ' || d.stage || coalesce(' with ' || d.counterparty, '') || ', expected to close '
        || to_char(d.expected_close, 'DD Mon YYYY')
        || coalesce(', worth ' || d.currency || ' ' || to_char(d.value_amount, 'FM999,999,999,990'), '') || '.',
      'Attention now could secure this revenue on time.',
      coalesce('Next step on record: ' || d.next_step || '. ', '') || 'Make sure the next step is booked before the close date.',
      case when d.stage = 'negotiation' then 'high' else 'medium' end,
      'deal', d.id, d.expected_close, 'closing_deal:' || d.id
    from public.deals d
    where d.org_id = p_org and d.stage in ('proposal', 'negotiation')
      and d.expected_close between current_date and current_date + 14
    union all
    -- New pipeline in the last 30 days less than half of the 30 days before.
    select x.business_id, 'warning', 'declining_pipeline',
      'New pipeline falling: ' || b.name,
      'New deals in the last 30 days are worth ' || x.currency || ' ' || to_char(x.recent, 'FM999,999,999,990')
        || ', against ' || x.currency || ' ' || to_char(x.previous, 'FM999,999,999,990') || ' in the 30 days before.',
      'Fewer new deals now usually means less revenue in the months ahead.',
      'Review lead sources and outreach for this business with the sales owner.',
      case when x.recent = 0 then 'high' else 'medium' end,
      'business', x.business_id, current_date, 'declining_pipeline:' || x.business_id || ':' || x.currency
    from (
      select d.business_id, d.currency,
        coalesce(sum(d.value_amount) filter (where d.created_at >= v_run - interval '30 days'), 0) as recent,
        coalesce(sum(d.value_amount) filter (where d.created_at < v_run - interval '30 days'), 0) as previous
      from public.deals d
      where d.org_id = p_org and d.created_at >= v_run - interval '60 days'
      group by d.business_id, d.currency
    ) x join public.businesses b on b.id = x.business_id
    where x.previous > 0 and x.recent < x.previous / 2
    union all
    -- Latest month's spending more than a quarter above the average of the three months before.
    select f.business_id, 'warning', 'budget_overrun',
      'Spending up: ' || b.name,
      'Expenses for ' || to_char(f.period, 'Mon YYYY') || ' were ' || f.currency || ' ' || to_char(f.expenses, 'FM999,999,999,990')
        || ', against an average of ' || f.currency || ' ' || to_char(f.avg_prev, 'FM999,999,999,990') || ' over the previous months.',
      'Costs rising faster than planned reduce cash and margin.',
      'Ask the finance owner what drove the increase and whether it will continue.',
      case when f.expenses > f.avg_prev * 1.5 then 'high' else 'medium' end,
      'business', f.business_id, f.period, 'budget_overrun:' || f.business_id || ':' || f.currency || ':' || f.period
    from (
      select fl.*, (select avg(p.expenses) from public.financials p
          where p.business_id = fl.business_id and p.currency = fl.currency and p.expenses is not null
            and p.period between fl.period - interval '3 months' and fl.period - interval '1 month') as avg_prev,
        (select count(*) from public.financials p
          where p.business_id = fl.business_id and p.currency = fl.currency and p.expenses is not null
            and p.period between fl.period - interval '3 months' and fl.period - interval '1 month') as n_prev
      from (select distinct on (business_id, currency) * from public.financials
            where org_id = p_org and expenses is not null order by business_id, currency, period desc) fl
    ) f join public.businesses b on b.id = f.business_id
    where f.n_prev >= 2 and f.avg_prev > 0 and f.expenses > f.avg_prev * 1.25
      and f.period >= date_trunc('month', current_date) - interval '2 months'
    union all
    -- Open risks rated high (likelihood x impact of 15 or more).
    select r.business_id, 'warning', 'high_risk',
      'High risk: ' || r.title,
      'Rated likelihood ' || r.likelihood || ' and impact ' || r.impact || ' out of 5' || coalesce(', owner ' || r.owner_name, '') || '.'
        || case when r.mitigation is null then ' No mitigation recorded.' else '' end,
      coalesce(left(r.description, 500), 'If it happens, this could seriously affect the business.'),
      coalesce('Mitigation on record: ' || left(r.mitigation, 400) || '. Check it is under way.', 'Agree a mitigation and an owner.'),
      case when r.likelihood * r.impact >= 20 then 'critical' else 'high' end,
      'risk', r.id, null::date, 'high_risk:' || r.id
    from public.risks r
    where r.org_id = p_org and r.status <> 'closed' and r.likelihood * r.impact >= 15
    union all
    -- Dates found in documents that fall in the next 30 days.
    select doc.business_id, 'warning', 'contract_deadline',
      'Coming up: ' || left(coalesce(nullif(e ->> 'what', ''), 'date'), 150) || ' (' || doc.title || ')',
      'The document "' || doc.title || '" mentions ' || to_char((e ->> 'date')::date, 'DD Mon YYYY') || '.',
      'Missing a contractual date can mean penalties, a lapsed right or a lost renewal.',
      'Check what the document requires by then and put it on the agenda.',
      case when (e ->> 'date')::date <= current_date + 7 then 'high' else 'medium' end,
      'document', doc.id, (e ->> 'date')::date, 'contract_deadline:' || doc.id || ':' || (e ->> 'date')
    from public.documents doc
    cross join lateral jsonb_array_elements(case when jsonb_typeof(doc.extracted -> 'dates') = 'array' then doc.extracted -> 'dates' else '[]'::jsonb end) e
    where doc.org_id = p_org and jsonb_typeof(e) = 'object' and (e ->> 'date') ~ '^\d{4}-\d{2}-\d{2}$'
      and (e ->> 'date') between to_char(current_date, 'YYYY-MM-DD') and to_char(current_date + 30, 'YYYY-MM-DD')
  ), upserted as (
    insert into public.radar_signals as s (org_id, business_id, kind, category, title, detail, impact, recommended_action,
      importance, source_type, source_id, relevant_date, detected_by, dedupe_key, last_seen_at)
    select distinct on (f.dedupe_key) p_org, f.business_id, f.kind, f.category, left(f.title, 300), left(f.detail, 2000),
      left(f.impact, 1000), left(f.recommended_action, 1000), f.importance, f.source_type, f.source_id, f.relevant_date,
      'rules', f.dedupe_key, v_run
    from found f
    on conflict (org_id, dedupe_key) do update set
      business_id = excluded.business_id, title = excluded.title, detail = excluded.detail, impact = excluded.impact,
      recommended_action = excluded.recommended_action, importance = excluded.importance,
      relevant_date = excluded.relevant_date, last_seen_at = excluded.last_seen_at,
      status = case when s.status = 'cleared' then 'open' else s.status end,
      status_changed_by = case when s.status = 'cleared' then null else s.status_changed_by end,
      status_changed_at = case when s.status = 'cleared' then v_run else s.status_changed_at end
    returning 1
  )
  select count(*) into v_count from upserted;

  -- Findings whose cause has gone away clear themselves.
  update public.radar_signals set status = 'cleared', status_changed_by = null, status_changed_at = v_run
  where org_id = p_org and detected_by = 'rules' and status in ('open', 'acknowledged') and last_seen_at < v_run;

  return v_count;
end $$;

create or replace function app.refresh_radar_all() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select id from public.organisations where status = 'active' loop
    perform app.refresh_radar(o);
  end loop;
end $$;
revoke all on function app.refresh_radar(uuid), app.refresh_radar_all() from public, anon, authenticated;

-- A member can ask for a fresh scan of their organisation.
create or replace function public.refresh_radar(p_org uuid) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_member(p_org) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return app.refresh_radar(p_org);
end $$;
revoke all on function public.refresh_radar(uuid) from public, anon;
grant execute on function public.refresh_radar(uuid) to authenticated;

-- Used by the scheduled review for what only reading can find. Not callable by users.
create or replace function app.record_radar_signal(p_org uuid, p_signal jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_source_type text := coalesce(nullif(p_signal ->> 'source_type', ''), 'none');
  v_source uuid := nullif(p_signal ->> 'source_id', '')::uuid; v_business uuid := nullif(p_signal ->> 'business_id', '')::uuid;
  v_ok boolean;
begin
  if v_source_type not in ('matter', 'document', 'business', 'none') then raise exception 'Unsupported source'; end if;
  v_ok := case v_source_type
    when 'matter' then exists (select 1 from public.matters where id = v_source and org_id = p_org)
    when 'document' then exists (select 1 from public.documents where id = v_source and org_id = p_org)
    when 'business' then exists (select 1 from public.businesses where id = v_source and org_id = p_org)
    else v_source is null end;
  if not v_ok then raise exception 'Source not found in this organisation'; end if;
  if v_source_type = 'business' then v_business := v_source; end if;
  insert into public.radar_signals as s (org_id, business_id, kind, category, title, detail, impact, recommended_action,
    importance, source_type, source_id, relevant_date, detected_by, dedupe_key)
  values (p_org, v_business, p_signal ->> 'kind', p_signal ->> 'category', left(p_signal ->> 'title', 300),
    left(p_signal ->> 'detail', 2000), left(p_signal ->> 'impact', 1000), left(p_signal ->> 'recommended_action', 1000),
    coalesce(p_signal ->> 'importance', 'medium'), v_source_type, v_source, nullif(p_signal ->> 'relevant_date', '')::date, 'ai',
    'ai:' || left(coalesce(nullif(p_signal ->> 'key', ''), (p_signal ->> 'category') || ':' || coalesce(v_source::text, md5(lower(p_signal ->> 'title')))), 290))
  on conflict (org_id, dedupe_key) do update set
    title = excluded.title, detail = excluded.detail, impact = excluded.impact,
    recommended_action = excluded.recommended_action, importance = excluded.importance, last_seen_at = now()
  returning id into v_id;
  return v_id;
end $$;
revoke all on function app.record_radar_signal(uuid, jsonb) from public, anon, authenticated;

-- People act on signals. Every change is audited.
create or replace function public.set_radar_status(p_signal uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.radar_signals;
begin
  select * into s from public.radar_signals where id = p_signal;
  if s.id is null or not app.can_see_radar_signal(s.org_id, s.source_type, s.source_id, s.business_id) then
    raise exception 'Not found' using errcode = '42501';
  end if;
  if p_status not in ('open', 'acknowledged', 'actioned', 'dismissed') then raise exception 'Invalid status' using errcode = '23514'; end if;
  update public.radar_signals set status = p_status, status_changed_by = auth.uid(), status_changed_at = now() where id = p_signal;
  perform app.audit(s.org_id, 'radar.' || p_status, 'radar_signal', s.id, jsonb_build_object('title', s.title, 'from', s.status));
end $$;

-- Turn a signal into an agenda task, linked back to it.
create or replace function public.radar_to_action(p_signal uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.radar_signals; v_item uuid;
begin
  select * into s from public.radar_signals where id = p_signal;
  if s.id is null or not app.can_see_radar_signal(s.org_id, s.source_type, s.source_id, s.business_id) then
    raise exception 'Not found' using errcode = '42501';
  end if;
  if not app.has_permission(s.org_id, 'agenda.manage') or (s.business_id is not null and not app.can_edit_business(s.org_id, s.business_id)) then
    raise exception 'Not allowed to add tasks here' using errcode = '42501';
  end if;
  if s.action_item_id is not null then return s.action_item_id; end if;
  insert into public.action_items (org_id, business_id, title, description, owner_type, owner_membership_id, due_date, priority,
    source_type, source_id, created_by)
  values (s.org_id, s.business_id, left(s.title, 300), s.recommended_action || E'\n\n' || s.detail, 'human',
    app.current_membership(s.org_id), case when s.relevant_date >= current_date then s.relevant_date end,
    case s.importance when 'critical' then 'critical' when 'high' then 'high' else 'normal' end, 'radar', s.id, auth.uid())
  returning id into v_item;
  update public.radar_signals set action_item_id = v_item, status = 'actioned', status_changed_by = auth.uid(), status_changed_at = now()
  where id = s.id;
  perform app.audit(s.org_id, 'radar.actioned', 'radar_signal', s.id, jsonb_build_object('title', s.title, 'action_item', v_item));
  return v_item;
end $$;
revoke all on function public.set_radar_status(uuid, text), public.radar_to_action(uuid) from public, anon;
grant execute on function public.set_radar_status(uuid, text), public.radar_to_action(uuid) to authenticated;

-- Scan every hour.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'radar-refresh';
    perform cron.schedule('radar-refresh', '7 * * * *', 'select app.refresh_radar_all()');
  end if;
end $$;
