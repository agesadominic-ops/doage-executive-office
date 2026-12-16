-- Executive Office: a personal workspace with priorities, private notes and a commitments register.
-- Priorities and notes are private to the person who wrote them; nobody else in the organisation,
-- owners included, can read them. Commitments follow their matter, or their owner and business.

create table public.priorities (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  membership_id uuid not null,
  title text not null check (length(trim(title)) between 2 and 300),
  note text check (note is null or length(note) <= 2000),
  horizon text not null default 'today' check (horizon in ('today', 'week', 'quarter')),
  position integer not null default 0,
  business_id uuid,
  matter_id uuid,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, membership_id) references public.memberships (org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id),
  foreign key (org_id, matter_id) references public.matters (org_id, id) on delete set null (matter_id)
);
create index priorities_owner on public.priorities (membership_id, horizon, position);
create trigger priorities_touch before update on public.priorities for each row execute function app.touch_updated_at();

create table public.office_notes (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  membership_id uuid not null,
  business_id uuid,
  title text not null check (length(trim(title)) between 1 and 200),
  body text not null default '' check (length(body) <= 20000),
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, membership_id) references public.memberships (org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id)
);
create index office_notes_owner on public.office_notes (membership_id, pinned desc, updated_at desc);
create trigger office_notes_touch before update on public.office_notes for each row execute function app.touch_updated_at();

-- Promises: ones Dominic made ("mine") and ones made to him ("theirs").
create table public.commitments (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  owner_membership_id uuid not null,
  business_id uuid,
  matter_id uuid,
  direction text not null check (direction in ('mine', 'theirs')),
  description text not null check (length(trim(description)) between 2 and 500),
  counterpart text check (counterpart is null or length(counterpart) <= 200),
  due_date date,
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  detected_by text not null default 'manual' check (detected_by in ('manual', 'ai')),
  completed_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, owner_membership_id) references public.memberships (org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id),
  foreign key (org_id, matter_id) references public.matters (org_id, id) on delete cascade
);
create index commitments_open on public.commitments (org_id, status, due_date);
create unique index commitments_matter_dedupe on public.commitments (matter_id, lower(description)) where matter_id is not null;
create trigger commitments_touch before update on public.commitments for each row execute function app.touch_updated_at();

create or replace function app.commitment_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'done' and old.status is distinct from 'done' then new.completed_at := now();
  elsif new.status <> 'done' then new.completed_at := null; end if;
  return new;
end $$;
create trigger commitments_stamp before update of status on public.commitments for each row execute function app.commitment_stamp();

create or replace function app.can_see_commitment(p_org uuid, p_matter uuid, p_business uuid, p_owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when p_matter is not null then exists (select 1 from public.matters m where m.id = p_matter and m.org_id = p_org
      and app.can_see_matter(m.org_id, m.account_id, m.business_id, m.owner_membership_id, m.delegated_to_membership_id))
    else app.is_member(p_org) and (p_owner = app.current_membership(p_org)
      or (p_business is not null and app.can_see_business(p_org, p_business)))
  end
$$;
revoke all on function app.can_see_commitment(uuid, uuid, uuid, uuid), app.commitment_stamp() from public, anon;
grant execute on function app.can_see_commitment(uuid, uuid, uuid, uuid) to authenticated;

alter table public.priorities enable row level security;
alter table public.office_notes enable row level security;
alter table public.commitments enable row level security;

create policy priorities_own on public.priorities for all to authenticated
  using (app.is_member(org_id) and membership_id = app.current_membership(org_id))
  with check (app.is_member(org_id) and membership_id = app.current_membership(org_id)
    and (business_id is null or app.can_see_business(org_id, business_id))
    and (matter_id is null or exists (select 1 from public.matters m where m.id = matter_id and m.org_id = priorities.org_id)));

create policy office_notes_own on public.office_notes for all to authenticated
  using (app.is_member(org_id) and membership_id = app.current_membership(org_id))
  with check (app.is_member(org_id) and membership_id = app.current_membership(org_id)
    and (business_id is null or app.can_see_business(org_id, business_id)));

create policy commitments_read on public.commitments for select to authenticated
  using (app.can_see_commitment(org_id, matter_id, business_id, owner_membership_id));
create policy commitments_insert on public.commitments for insert to authenticated
  with check (detected_by = 'manual' and created_by = auth.uid()
    and owner_membership_id = app.current_membership(org_id)
    and (business_id is null or app.can_see_business(org_id, business_id))
    and app.can_see_commitment(org_id, matter_id, business_id, owner_membership_id));
create policy commitments_update on public.commitments for update to authenticated
  using (app.can_see_commitment(org_id, matter_id, business_id, owner_membership_id))
  with check (app.can_see_commitment(org_id, matter_id, business_id, owner_membership_id));
create policy commitments_delete on public.commitments for delete to authenticated
  using (detected_by = 'manual' and created_by = auth.uid());

-- Supabase grants new tables to anon and authenticated by default; start from nothing.
revoke all on public.priorities, public.office_notes, public.commitments from anon, authenticated;
grant select, insert, delete on public.priorities, public.office_notes to authenticated;
grant update (title, note, horizon, position, business_id, matter_id, done_at) on public.priorities to authenticated;
grant update (title, body, pinned, business_id) on public.office_notes to authenticated;
grant select, delete on public.commitments to authenticated;
grant insert (org_id, owner_membership_id, business_id, matter_id, direction, description, counterpart, due_date, created_by)
  on public.commitments to authenticated;
grant update (direction, description, counterpart, due_date, status) on public.commitments to authenticated;

-- Claude's review may now also record structured commitments under the key commitment_items:
-- [{"direction": "mine" | "theirs", "description": "...", "counterpart": "...", "due_date": "YYYY-MM-DD"}]
create or replace function app.record_matter_insight(p_matter uuid, p_insight jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_m public.matters; v_triage text := p_insight ->> 'triage'; v_due date; v_owner uuid; v_item jsonb; v_item_due date;
begin
  select * into v_m from public.matters where id = p_matter for update;
  if v_m.id is null then raise exception 'No such matter'; end if;
  if v_triage is not null and v_triage not in ('needs_reply', 'fyi', 'noise') then raise exception 'Unknown triage %', v_triage; end if;
  begin v_due := nullif(p_insight ->> 'due_date', '')::date; exception when others then v_due := null; end;

  update public.matters set
    triage = case when triage_overridden then triage else coalesce(v_triage, triage) end,
    summary = coalesce(left(p_insight ->> 'summary', 2000), summary),
    title = coalesce(nullif(left(trim(p_insight ->> 'title'), 300), ''), title),
    insight = jsonb_strip_nulls(jsonb_build_object(
      'developments', p_insight -> 'developments', 'open_questions', p_insight -> 'open_questions',
      'commitments', p_insight -> 'commitments', 'next_steps', p_insight -> 'next_steps')),
    suggested_reply = coalesce(left(p_insight ->> 'suggested_reply', 8000), suggested_reply),
    due_date = coalesce(due_date, v_due),
    detected_by = case when detected_by = 'rules' then 'ai' else detected_by end,
    reason = case when detected_by = 'rules' and v_triage is not null then
      case v_triage when 'needs_reply' then 'Claude: needs your reply' when 'fyi' then 'Claude: for information' else 'Claude: no reply needed' end
      else reason end,
    reviewed_at = now()
  where id = p_matter;

  v_owner := coalesce(v_m.owner_membership_id, (select a.owner_membership_id from public.mail_accounts a where a.id = v_m.account_id));
  if v_owner is not null and jsonb_typeof(p_insight -> 'commitment_items') = 'array' then
    for v_item in select * from jsonb_array_elements(p_insight -> 'commitment_items') loop
      continue when coalesce(v_item ->> 'direction', '') not in ('mine', 'theirs')
        or length(trim(coalesce(v_item ->> 'description', ''))) < 2;
      begin v_item_due := nullif(v_item ->> 'due_date', '')::date; exception when others then v_item_due := null; end;
      insert into public.commitments (org_id, owner_membership_id, business_id, matter_id, direction, description,
        counterpart, due_date, detected_by, created_by)
      values (v_m.org_id, v_owner, v_m.business_id, v_m.id, v_item ->> 'direction', left(trim(v_item ->> 'description'), 500),
        nullif(left(trim(coalesce(v_item ->> 'counterpart', '')), 200), ''), v_item_due, 'ai', null)
      on conflict (matter_id, lower(description)) where matter_id is not null do nothing;
    end loop;
  end if;

  insert into public.matter_events (org_id, matter_id, type, note)
  values (v_m.org_id, p_matter, 'note', 'Reviewed by Claude' || coalesce(': ' || case v_triage
    when 'needs_reply' then 'needs your reply' when 'fyi' then 'for information only' when 'noise' then 'no reply needed' end, ''));
end $$;
revoke all on function app.record_matter_insight(uuid, jsonb) from public, anon, authenticated;
