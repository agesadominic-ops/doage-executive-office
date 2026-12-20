-- Strategy documents: the owner uploads the group strategy, and each leader (the GCOO, a country MD or anyone
-- else in the organisation) uploads their own. The scheduled review reads each one and proposes goals and KPIs
-- as a draft. A leader's goals are linked under the group goals they support, with a note on how well they
-- mirror the group strategy and which group goals they leave uncovered. Nothing becomes part of the plan until
-- the person confirms the draft.

create table public.strategy_documents (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  plan_id uuid not null,
  membership_id uuid not null references public.memberships (id) on delete cascade,
  uploaded_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- master: the group strategy everything else mirrors (strategy managers only); cascade: a leader's own.
  kind text not null check (kind in ('master', 'cascade')),
  title text not null check (length(trim(title)) between 2 and 200),
  role_title text check (role_title is null or length(role_title) <= 120),
  file_name text check (file_name is null or length(file_name) <= 255),
  mime text check (mime is null or length(mime) <= 120),
  size_bytes integer check (size_bytes is null or size_bytes between 1 and 20971520),
  storage_path text unique check (storage_path is null or storage_path like org_id::text || '/' || plan_id::text || '/%'),
  content_text text check (content_text is null or length(content_text) <= 200000),
  status text not null default 'waiting' check (status in ('waiting', 'drafted', 'confirmed', 'failed')),
  draft jsonb,
  alignment_score integer check (alignment_score is null or alignment_score between 0 and 100),
  review_note text check (review_note is null or length(review_note) <= 4000),
  created_objectives uuid[] not null default '{}',
  drafted_at timestamptz,
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (storage_path is not null or content_text is not null),
  foreign key (org_id, plan_id) references public.strategy_plans (org_id, id) on delete cascade
);
create index strategy_documents_plan on public.strategy_documents (plan_id, created_at desc);
create index strategy_documents_waiting on public.strategy_documents (created_at) where status = 'waiting';
create trigger strategy_documents_touch before update on public.strategy_documents for each row execute function app.touch_updated_at();

alter table public.strategy_documents enable row level security;
-- The person who uploaded it and the strategy managers see it.
create policy strategy_documents_read on public.strategy_documents for select to authenticated
  using (app.can_see_plan(plan_id) and (uploaded_by = auth.uid() or app.strategy_manager(org_id)));
create policy strategy_documents_insert on public.strategy_documents for insert to authenticated
  with check (uploaded_by = auth.uid() and status = 'waiting' and draft is null and created_objectives = '{}'
    and membership_id = app.current_membership(org_id) and app.can_see_plan(plan_id)
    and (kind = 'cascade' or app.strategy_manager(org_id)));
create policy strategy_documents_delete on public.strategy_documents for delete to authenticated
  using (uploaded_by = auth.uid() or app.strategy_manager(org_id));
revoke all on public.strategy_documents from anon, authenticated;
grant select, insert, delete on public.strategy_documents to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('strategy-docs', 'strategy-docs', false, 20971520)
on conflict (id) do nothing;
create policy strategy_docs_object_read on storage.objects for select to authenticated
  using (bucket_id = 'strategy-docs' and exists (select 1 from public.strategy_documents d where d.storage_path = storage.objects.name));
create policy strategy_docs_object_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'strategy-docs' and exists (select 1 from public.strategy_documents d
    where d.storage_path = storage.objects.name and d.uploaded_by = auth.uid()));
create policy strategy_docs_object_delete on storage.objects for delete to authenticated
  using (bucket_id = 'strategy-docs' and exists (select 1 from public.strategy_documents d where d.storage_path = storage.objects.name));

-- Alerts for the people who run the strategy (owners and the platform administrator), except one person.
create or replace function app.notify_strategy_managers(p_org uuid, p_except uuid, p_title text, p_body text, p_url text) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select m.user_id from public.memberships m
    where m.org_id = p_org and m.status = 'active' and m.user_id is distinct from p_except
      and (app.membership_has_permission(m.id, 'org.owner') or exists (select 1 from public.platform_admins a where a.user_id = m.user_id))
  loop
    perform app.notify(p_org, r.user_id, 'strategy', p_title, p_body, p_url);
  end loop;
end $$;

-- For the scheduled review: documents waiting for a draft, with the plan's current goals to link to.
create or replace function app.strategy_documents_to_draft(p_limit integer default 10) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x->>'created_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'document_id', d.id, 'kind', d.kind, 'title', d.title, 'role_title', d.role_title, 'created_at', d.created_at,
      'uploaded_by', coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1)),
      'file', case when d.storage_path is null then null else jsonb_build_object('name', d.file_name, 'mime', d.mime) end,
      'text', left(d.content_text, 60000),
      'plan', jsonb_build_object('id', pl.id, 'year', pl.year, 'title', pl.title, 'theme', pl.theme,
        'business', (select b.name from public.businesses b where b.id = pl.business_id)),
      'plan_goals', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', o.id, 'parent_id', o.parent_id, 'level', o.level, 'title', o.title, 'description', o.description,
          'owner', (select coalesce(nullif(op.full_name, ''), split_part(op.email, '@', 1)) from public.memberships om
                    join public.profiles op on op.id = om.user_id where om.id = o.owner_membership_id),
          'kpis', (select coalesce(jsonb_agg(jsonb_build_object('name', k.name, 'unit', k.unit, 'annual_target', k.annual_target)), '[]'::jsonb)
                   from public.strategy_kpis k where k.objective_id = o.id)
        ) order by o.position, o.created_at), '[]'::jsonb)
        from public.strategy_objectives o where o.plan_id = d.plan_id)
    ) as x
    from public.strategy_documents d
    join public.strategy_plans pl on pl.id = d.plan_id
    left join public.profiles p on p.id = d.uploaded_by
    where d.status = 'waiting'
    order by d.created_at
    limit greatest(1, least(p_limit, 50))
  ) s
$$;

-- The review's draft. Shape:
--   {"summary": text, "score": 0-100 (cascade only: how closely it mirrors the group strategy),
--    "gaps": [text], "objectives": [{"title", "description", "level", "parent_objective_id" (a goal already in the
--    plan) or "parent_index" (an earlier item in this list), "alignment": aligned|partial|not_aligned,
--    "alignment_note", "kpis": [{"name", "unit", "currency", "direction", "aggregation", "baseline",
--    "annual_target", "frequency"}]}]}
create or replace function app.record_strategy_draft(p_document uuid, p_draft jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.strategy_documents;
  o jsonb; k jsonb; i integer := 0; v_parent uuid; v_score integer;
begin
  select * into d from public.strategy_documents where id = p_document for update;
  if d.id is null then raise exception 'Strategy document not found'; end if;
  if d.status not in ('waiting', 'failed') then raise exception 'This document already has a draft'; end if;
  if jsonb_typeof(p_draft) <> 'object' or jsonb_typeof(p_draft->'objectives') <> 'array'
     or jsonb_array_length(p_draft->'objectives') not between 1 and 60 then
    raise exception 'The draft needs between 1 and 60 objectives';
  end if;
  for o in select value from jsonb_array_elements(p_draft->'objectives') loop
    if length(trim(coalesce(o->>'title', ''))) not between 2 and 300 then raise exception 'Objective % needs a title (2 to 300 characters)', i; end if;
    if length(coalesce(o->>'description', '')) > 4000 then raise exception 'Objective % has too long a description', i; end if;
    if coalesce(o->>'level', '') not in ('board', 'ceo', 'exco', 'department', 'individual') then raise exception 'Objective % has an unknown level', i; end if;
    if o ? 'parent_index' and o->>'parent_index' is not null then
      if (o->>'parent_index')::integer not between 0 and i - 1 then raise exception 'Objective % must come after its parent', i; end if;
    elsif o->>'parent_objective_id' is not null then
      v_parent := (o->>'parent_objective_id')::uuid;
      if not exists (select 1 from public.strategy_objectives so where so.id = v_parent and so.plan_id = d.plan_id) then
        raise exception 'Objective % links to a goal that is not in this plan', i;
      end if;
    elsif d.kind = 'cascade' and coalesce(o->>'alignment', '') <> 'not_aligned' then
      raise exception 'Objective % must link to a group goal, or be marked not_aligned', i;
    end if;
    if d.kind = 'cascade' and coalesce(o->>'alignment', '') not in ('aligned', 'partial', 'not_aligned') then
      raise exception 'Objective % needs an alignment', i;
    end if;
    if o ? 'kpis' and jsonb_typeof(o->'kpis') <> 'array' then raise exception 'Objective % kpis must be a list', i; end if;
    for k in select value from jsonb_array_elements(coalesce(o->'kpis', '[]'::jsonb)) loop
      if length(trim(coalesce(k->>'name', ''))) not between 2 and 200 then raise exception 'A KPI under objective % needs a name', i; end if;
      if jsonb_typeof(k->'annual_target') <> 'number' then raise exception 'KPI "%" needs a numeric annual_target', k->>'name'; end if;
      if coalesce(k->>'unit', 'number') not in ('number', 'currency', 'percent')
         or coalesce(k->>'direction', 'up') not in ('up', 'down')
         or coalesce(k->>'aggregation', 'sum') not in ('sum', 'average', 'last')
         or coalesce(k->>'frequency', 'monthly') not in ('daily', 'weekly', 'monthly')
         or (k->>'currency' is not null and k->>'currency' !~ '^[A-Z]{3}$')
         or (k ? 'baseline' and jsonb_typeof(k->'baseline') not in ('number', 'null')) then
        raise exception 'KPI "%" has an invalid setting', k->>'name';
      end if;
    end loop;
    i := i + 1;
  end loop;
  v_score := case when d.kind = 'cascade' and jsonb_typeof(p_draft->'score') = 'number'
    then greatest(0, least(100, round((p_draft->>'score')::numeric)::integer)) end;

  update public.strategy_documents
    set status = 'drafted', draft = p_draft, alignment_score = v_score, drafted_at = now(),
        review_note = left(nullif(trim(coalesce(p_draft->>'summary', '')), ''), 4000)
    where id = d.id;
  perform app.notify(d.org_id, d.uploaded_by, 'strategy', 'Your strategy draft is ready to check: ' || d.title,
    case when v_score is not null then format('It mirrors the group strategy at about %s%%.', v_score) end, '/strategy/documents/' || d.id);
  if d.kind = 'cascade' then
    perform app.notify_strategy_managers(d.org_id, d.uploaded_by,
      format('%s''s strategy has been read%s', coalesce(d.role_title, (select coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1)) from public.profiles p where p.id = d.uploaded_by)),
        case when v_score is not null then format(': %s%% aligned', v_score) else '' end),
      left(p_draft->>'summary', 400), '/strategy/documents/' || d.id);
  end if;
end $$;

-- When a document cannot be read (a scan without text, a password-protected file).
create or replace function app.record_strategy_failure(p_document uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.strategy_documents;
begin
  update public.strategy_documents set status = 'failed', review_note = left(coalesce(p_note, 'The document could not be read.'), 4000)
    where id = p_document and status = 'waiting' returning * into d;
  if d.id is null then raise exception 'No waiting strategy document with that id'; end if;
  perform app.notify(d.org_id, d.uploaded_by, 'strategy', 'Your strategy document could not be read: ' || d.title, d.review_note, '/strategy/documents/' || d.id);
end $$;

-- Ask for a fresh draft (after changing the group goals, for instance).
create or replace function public.redo_strategy_draft(p_document uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.strategy_documents;
begin
  select * into d from public.strategy_documents where id = p_document;
  if d.id is null or not (d.uploaded_by = auth.uid() or app.strategy_manager(d.org_id)) then
    raise exception 'That strategy document was not found' using errcode = '42501';
  end if;
  if d.status = 'confirmed' then raise exception 'This strategy is already part of the plan'; end if;
  update public.strategy_documents set status = 'waiting', draft = null, alignment_score = null, review_note = null, drafted_at = null where id = d.id;
end $$;

-- Turns a draft into goals and KPIs. p_skip lists the objectives (0-based) to leave out; their KPIs go too,
-- and anything under them moves up to their parent. A leader may confirm their own strategy under the group
-- goals while the targets are open; once they are locked, only the owner can.
create or replace function public.confirm_strategy_draft(p_document uuid, p_skip integer[] default '{}') returns integer
language plpgsql security definer set search_path = '' as $$
declare
  d public.strategy_documents;
  o jsonb; k jsonb; i integer := 0; n integer := 0;
  ids uuid[] := '{}'; made uuid[] := '{}'; v_parent uuid; v_id uuid; v_level text;
begin
  select * into d from public.strategy_documents where id = p_document for update;
  if d.id is null or not app.can_see_plan(d.plan_id) or not (d.uploaded_by = auth.uid() or app.strategy_manager(d.org_id)) then
    raise exception 'That strategy document was not found' using errcode = '42501';
  end if;
  if d.status <> 'drafted' then raise exception 'There is no draft to confirm yet'; end if;
  if not app.plan_open(d.plan_id) then
    raise exception 'The targets for this plan are locked. Ask the owner to confirm this strategy.';
  end if;
  for o in select value from jsonb_array_elements(d.draft->'objectives') loop
    if i = any(coalesce(p_skip, '{}')) then
      -- Left out: whatever sits under it attaches to its parent instead.
      ids := ids || (case when o->>'parent_index' is not null then ids[(o->>'parent_index')::integer + 1]
                          else (o->>'parent_objective_id')::uuid end);
    else
      v_parent := case when o->>'parent_index' is not null then ids[(o->>'parent_index')::integer + 1]
                       else (o->>'parent_objective_id')::uuid end;
      if v_parent is not null and not exists (select 1 from public.strategy_objectives so where so.id = v_parent and so.plan_id = d.plan_id) then
        raise exception 'A group goal this strategy links to has been removed. Ask for a fresh draft.';
      end if;
      if v_parent is null and d.kind = 'cascade' and not app.strategy_manager(d.org_id) then
        raise exception '"%" does not support any group goal. Untick it, or ask for a fresh draft.', o->>'title';
      end if;
      v_level := o->>'level';
      if d.kind = 'cascade' and v_level = 'board' then v_level := 'exco'; end if;
      insert into public.strategy_objectives (org_id, plan_id, parent_id, level, title, description, owner_membership_id, position, created_by)
      values (d.org_id, d.plan_id, v_parent, v_level, trim(o->>'title'), nullif(trim(coalesce(o->>'description', '')), ''),
              d.membership_id, i, auth.uid())
      returning id into v_id;
      ids := ids || v_id;
      made := made || v_id;
      n := n + 1;
      for k in select value from jsonb_array_elements(coalesce(o->'kpis', '[]'::jsonb)) loop
        insert into public.strategy_kpis (org_id, plan_id, objective_id, name, unit, currency, direction, aggregation, baseline,
                                          annual_target, frequency, owner_membership_id, created_by)
        values (d.org_id, d.plan_id, v_id, trim(k->>'name'), coalesce(k->>'unit', 'number'),
                case when coalesce(k->>'unit', 'number') = 'currency' then coalesce(k->>'currency', 'KES') end,
                coalesce(k->>'direction', 'up'), coalesce(k->>'aggregation', 'sum'), coalesce((k->>'baseline')::numeric, 0),
                (k->>'annual_target')::numeric, coalesce(k->>'frequency', 'monthly'), d.membership_id, auth.uid());
      end loop;
    end if;
    i := i + 1;
  end loop;
  if n = 0 then raise exception 'Keep at least one goal.'; end if;

  update public.strategy_documents
    set status = 'confirmed', confirmed_at = now(), confirmed_by = auth.uid(),
        created_objectives = made
    where id = d.id;
  perform app.audit(d.org_id, 'strategy.document_confirmed', 'strategy_document', d.id, jsonb_build_object('goals', n, 'kind', d.kind));
  if d.kind = 'cascade' then
    perform app.notify_strategy_managers(d.org_id, auth.uid(),
      format('%s''s strategy is now in the plan (%s goals)', coalesce(d.role_title, 'A leader'), n), d.title, '/strategy/' || d.plan_id);
  end if;
  return n;
end $$;

revoke all on function app.notify_strategy_managers(uuid, uuid, text, text, text), app.strategy_documents_to_draft(integer),
  app.record_strategy_draft(uuid, jsonb), app.record_strategy_failure(uuid, text) from public, anon, authenticated;
revoke all on function public.redo_strategy_draft(uuid), public.confirm_strategy_draft(uuid, integer[]) from public, anon;
grant execute on function public.redo_strategy_draft(uuid), public.confirm_strategy_draft(uuid, integer[]) to authenticated;
