-- The AI management team (brief section 6): 14 agents per organisation, each with a mandate, a
-- business scope, tasks people give them, tasks they give each other, messages between them and a
-- record of the work they finished. The work itself is done by the scheduled review (docs/mail-review.md,
-- "AI management team"), which reads queued tasks and writes results through app.record_agent_work.
-- Agents only research, analyse and recommend: nothing they write approves, sends or commits anything.

create table public.agents (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  key text not null check (key in ('chief_of_staff', 'strategy', 'operations', 'sales', 'business_development', 'finance',
    'marketing', 'research', 'delivery', 'customer_success', 'risk_compliance', 'investment', 'people', 'productivity')),
  name text not null check (length(trim(name)) between 2 and 80),
  mandate text not null check (length(mandate) <= 2000),
  instructions text check (instructions is null or length(instructions) <= 4000),
  business_ids uuid[] not null default '{}',
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, key)
);

create or replace function app.seed_agents(p_org uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.agents (org_id, key, name, mandate)
  select p_org, k, n, m from (values
    ('chief_of_staff', 'Chief of Staff', 'Coordinates the team: receives instructions, allocates work to the right directors, challenges weak reasoning and consolidates findings into decisions required, recommendations, disagreements, risks and proposed actions.'),
    ('strategy', 'Strategy Director', 'Corporate strategy, business models, growth and market entry.'),
    ('operations', 'Operations Director', 'Operational planning, processes, execution and KPIs.'),
    ('sales', 'Sales Director', 'Sales pipeline, lead conversion, proposals and revenue growth.'),
    ('business_development', 'Business Development Director', 'Partnerships, distribution, strategic relationships and new markets.'),
    ('finance', 'Finance Director', 'Budgets, cash flow, financial modelling and profitability.'),
    ('marketing', 'Marketing Director', 'Brand positioning, campaigns, communications and demand generation.'),
    ('research', 'Research and Intelligence Director', 'Market research, competitor intelligence, regulatory developments and opportunities.'),
    ('delivery', 'Project and Delivery Director', 'Project milestones, deliverables, dependencies and execution.'),
    ('customer_success', 'Customer Success Director', 'Customer experience, retention and service delivery.'),
    ('risk_compliance', 'Risk and Compliance Director', 'Risk assessment, regulatory issues (including the Kenya Data Protection Act 2019), contracts and compliance monitoring.'),
    ('investment', 'Investment and Capital Director', 'Investor mapping, fundraising, valuation and capital strategy.'),
    ('people', 'People and Talent Director', 'Recruitment, organisational design and talent development.'),
    ('productivity', 'Personal Productivity Director', 'Calendar, personal priorities, meetings and executive workload.')
  ) as a(k, n, m)
  on conflict (org_id, key) do nothing;
$$;
revoke all on function app.seed_agents(uuid) from public, anon, authenticated;

create or replace function app.seed_agents_for_new_org() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.seed_agents(new.id);
  return new;
end $$;
create trigger organisations_seed_agents after insert on public.organisations
  for each row execute function app.seed_agents_for_new_org();
select app.seed_agents(id) from public.organisations;

create table public.agent_tasks (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  agent_key text not null,
  title text not null check (length(trim(title)) between 2 and 300),
  brief text not null check (length(trim(brief)) between 2 and 8000),
  status text not null default 'queued' check (status in ('queued', 'working', 'needs_input', 'done', 'cancelled')),
  requested_by uuid references auth.users (id),
  requested_by_agent text,
  parent_task_id uuid references public.agent_tasks (id) on delete cascade,
  due_date date,
  result text check (result is null or length(result) <= 20000),
  recommendations jsonb not null default '[]' check (jsonb_typeof(recommendations) = 'array'),
  disagreements text check (disagreements is null or length(disagreements) <= 4000),
  evidence_gaps jsonb not null default '[]' check (jsonb_typeof(evidence_gaps) = 'array'),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade,
  foreign key (org_id, agent_key) references public.agents (org_id, key) on update cascade,
  check (requested_by is not null or requested_by_agent is not null)
);
create index agent_tasks_queue on public.agent_tasks (status, created_at) where status = 'queued';
create index agent_tasks_agent on public.agent_tasks (org_id, agent_key, created_at desc);
create index agent_tasks_parent on public.agent_tasks (parent_task_id) where parent_task_id is not null;

create table public.agent_messages (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  task_id uuid not null references public.agent_tasks (id) on delete cascade,
  from_agent text,
  from_user uuid references auth.users (id),
  to_agent text,
  body text not null check (length(trim(body)) between 1 and 8000),
  created_at timestamptz not null default now(),
  check ((from_agent is null) <> (from_user is null))
);
create index agent_messages_task on public.agent_messages (task_id, created_at);

-- Who sees a task: business tasks follow the business; others belong to whoever asked, and to people
-- who manage the agents. Subtasks follow their root task.
create or replace function app.can_see_agent_root(p_org uuid, p_business uuid, p_requested_by uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and case when p_business is not null then app.can_see_business(p_org, p_business)
    else p_requested_by = auth.uid() or app.has_permission(p_org, 'agents.configure') end;
$$;

create or replace function app.can_see_agent_task(p_task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with recursive up as (
    select id, parent_task_id, org_id, business_id, requested_by from public.agent_tasks where id = p_task
    union all
    select t.id, t.parent_task_id, t.org_id, t.business_id, t.requested_by from public.agent_tasks t join up on t.id = up.parent_task_id
  )
  select exists (
    select 1 from up where up.parent_task_id is null and app.can_see_agent_root(up.org_id, up.business_id, up.requested_by)
  );
$$;

create or replace function app.can_task_agents(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission(p_org, 'agents.configure') or app.has_permission(p_org, 'agenda.manage');
$$;

alter table public.agents enable row level security;
alter table public.agent_tasks enable row level security;
alter table public.agent_messages enable row level security;

create policy agents_read on public.agents for select to authenticated using (app.is_member(org_id));
create policy agents_update on public.agents for update to authenticated
  using (app.has_permission(org_id, 'agents.configure')) with check (app.has_permission(org_id, 'agents.configure'));

-- Uses the row's own columns for top-level tasks: a row being inserted is not yet visible to lookups.
create policy agent_tasks_read on public.agent_tasks for select to authenticated using (
  case when parent_task_id is null then app.can_see_agent_root(org_id, business_id, requested_by)
  else app.can_see_agent_task(parent_task_id) end);
create policy agent_tasks_insert on public.agent_tasks for insert to authenticated with check (
  requested_by = auth.uid() and requested_by_agent is null and parent_task_id is null and status = 'queued'
  and result is null and app.can_task_agents(org_id)
  and (business_id is null or app.can_see_business(org_id, business_id))
);
-- People may only cancel a task, or send it back to the queue with a follow-up (see agent_messages).
create policy agent_tasks_update on public.agent_tasks for update to authenticated
  using (app.can_see_agent_task(id) and app.can_task_agents(org_id))
  with check (app.can_task_agents(org_id) and status in ('queued', 'cancelled'));

create policy agent_messages_read on public.agent_messages for select to authenticated using (app.can_see_agent_task(task_id));
create policy agent_messages_insert on public.agent_messages for insert to authenticated with check (
  from_user = auth.uid() and from_agent is null and app.can_see_agent_task(task_id) and app.can_task_agents(org_id)
  and org_id = (select t.org_id from public.agent_tasks t where t.id = task_id)
);

revoke all on public.agents, public.agent_tasks, public.agent_messages from anon, authenticated;
grant select on public.agents, public.agent_tasks, public.agent_messages to authenticated;
grant update (name, instructions, business_ids, enabled) on public.agents to authenticated;
grant insert (org_id, business_id, agent_key, title, brief, due_date, requested_by) on public.agent_tasks to authenticated;
grant update (status) on public.agent_tasks to authenticated;
grant insert (org_id, task_id, from_user, to_agent, body) on public.agent_messages to authenticated;

create or replace function app.agent_task_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  new.completed_at := case when new.status = 'done' then coalesce(old.completed_at, now()) end;
  return new;
end $$;
create trigger agent_tasks_touch before update on public.agent_tasks for each row execute function app.agent_task_touch();

-- A person's follow-up sends the task back to the agent at the next review.
create or replace function app.agent_message_requeue() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.from_user is not null then
    update public.agent_tasks set status = 'queued' where id = new.task_id and status in ('done', 'needs_input');
  end if;
  return new;
end $$;
create trigger agent_messages_requeue after insert on public.agent_messages for each row execute function app.agent_message_requeue();

-- For the scheduled review: queued tasks with everything needed to work them.
create or replace function app.agent_tasks_to_work(p_limit integer default 20) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x ->> 'created_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'task_id', t.id, 'org_id', t.org_id, 'agent', t.agent_key, 'agent_name', a.name, 'mandate', a.mandate,
      'instructions', a.instructions, 'agent_business_ids', a.business_ids,
      'business', (select b.name from public.businesses b where b.id = t.business_id), 'business_id', t.business_id,
      'title', t.title, 'brief', t.brief, 'due_date', t.due_date, 'requested_by_agent', t.requested_by_agent,
      'parent_task_id', t.parent_task_id, 'previous_result', t.result, 'created_at', t.created_at,
      'messages', coalesce((select jsonb_agg(jsonb_build_object('from', coalesce(m.from_agent, 'person'), 'to', m.to_agent, 'body', m.body, 'at', m.created_at) order by m.created_at)
        from public.agent_messages m where m.task_id = t.id), '[]'::jsonb),
      'subtasks', coalesce((select jsonb_agg(jsonb_build_object('task_id', s.id, 'agent', s.agent_key, 'title', s.title, 'status', s.status, 'result', s.result) order by s.created_at)
        from public.agent_tasks s where s.parent_task_id = t.id), '[]'::jsonb)
    ) as x
    from public.agent_tasks t join public.agents a on a.org_id = t.org_id and a.key = t.agent_key
    where t.status = 'queued' and a.enabled
      -- A task that handed work to other agents waits until all of them are finished.
      and not exists (select 1 from public.agent_tasks s where s.parent_task_id = t.id and s.status in ('queued', 'working'))
    order by t.created_at limit p_limit
  ) q;
$$;
revoke all on function app.agent_tasks_to_work(integer) from public, anon, authenticated;

-- Writes an agent's work. p_work keys: status ('done' | 'needs_input' | 'waiting'), result (markdown text),
-- recommendations (array of {title, rationale, evidence, owner, due_date}), disagreements (text),
-- evidence_gaps (array of text), messages (array of {to, body}: notes to other agents on this task),
-- subtasks (array of {agent, title, brief}: work handed to other agents; the task then waits for them).
create or replace function app.record_agent_work(p_task uuid, p_work jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.agent_tasks;
  m jsonb;
  s jsonb;
  v_status text := coalesce(p_work ->> 'status', 'done');
  v_children integer := 0;
begin
  select * into t from public.agent_tasks where id = p_task for update;
  if t.id is null then raise exception 'No such task'; end if;
  if t.status not in ('queued', 'working') then raise exception 'That task is not waiting for work'; end if;
  if v_status not in ('done', 'needs_input', 'waiting') then raise exception 'Unknown status %', v_status; end if;

  for m in select * from jsonb_array_elements(coalesce(p_work -> 'messages', '[]')) loop
    insert into public.agent_messages (org_id, task_id, from_agent, to_agent, body)
    values (t.org_id, t.id, t.agent_key, nullif(m ->> 'to', ''), left(m ->> 'body', 8000));
  end loop;

  for s in select * from jsonb_array_elements(coalesce(p_work -> 'subtasks', '[]')) loop
    if (s ->> 'agent') = t.agent_key then continue; end if;
    insert into public.agent_tasks (org_id, business_id, agent_key, title, brief, requested_by_agent, parent_task_id, due_date)
    values (t.org_id, t.business_id, s ->> 'agent', left(s ->> 'title', 300), left(s ->> 'brief', 8000), t.agent_key, t.id, t.due_date);
    v_children := v_children + 1;
  end loop;

  update public.agent_tasks set
    status = case when v_status = 'waiting' or v_children > 0 then 'queued' else v_status end,
    result = coalesce(nullif(p_work ->> 'result', ''), result),
    recommendations = coalesce(p_work -> 'recommendations', recommendations),
    disagreements = coalesce(nullif(p_work ->> 'disagreements', ''), disagreements),
    evidence_gaps = coalesce(p_work -> 'evidence_gaps', evidence_gaps)
  where id = t.id;
  return jsonb_build_object('task_id', t.id, 'subtasks', v_children);
end $$;
revoke all on function app.record_agent_work(uuid, jsonb) from public, anon, authenticated;
