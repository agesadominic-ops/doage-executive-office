-- AI Executive Committee and Decision Room.
-- A person raises a decision with its options. When it is sent for review, the Executive Assistant's
-- committee (finance, legal and risk, operations, strategy, people, communications) gives one opinion per
-- seat. Opinions are advice only: the database lets only a signed-in person who holds decisions.approve
-- approve, reject or defer a decision, so no recommendation can ever become a decision by itself.

create table public.decisions (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  matter_id uuid,
  raised_by uuid not null,
  title text not null check (length(trim(title)) between 3 and 200),
  question text not null check (length(trim(question)) between 3 and 1000),
  background text check (background is null or length(background) <= 8000),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 6),
  deadline date,
  status text not null default 'draft' check (status in ('draft', 'in_review', 'approved', 'rejected', 'deferred', 'withdrawn')),
  review_requested_at timestamptz,
  chosen_option integer,
  decision_note text check (decision_note is null or length(decision_note) <= 4000),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check (chosen_option is null or chosen_option between 0 and 5),
  check (status <> 'approved' or chosen_option is not null),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id),
  foreign key (org_id, matter_id) references public.matters (org_id, id) on delete set null (matter_id),
  foreign key (org_id, raised_by) references public.memberships (org_id, id) on delete cascade
);
create index decisions_org_status on public.decisions (org_id, status, updated_at desc);
create trigger decisions_touch before update on public.decisions for each row execute function app.touch_updated_at();

create table public.committee_opinions (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  decision_id uuid not null,
  seat text not null check (seat in ('chief_of_staff', 'finance', 'legal_risk', 'operations', 'strategy', 'people', 'communications')),
  stance text not null check (stance in ('support', 'support_with_conditions', 'oppose', 'need_more_information')),
  recommended_option integer check (recommended_option is null or recommended_option between 0 and 5),
  summary text not null check (length(summary) between 3 and 600),
  reasoning text check (reasoning is null or length(reasoning) <= 6000),
  risks jsonb not null default '[]'::jsonb check (jsonb_typeof(risks) = 'array'),
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array'),
  created_at timestamptz not null default now(),
  foreign key (org_id, decision_id) references public.decisions (org_id, id) on delete cascade
);
create index committee_opinions_decision on public.committee_opinions (decision_id, created_at);

-- Who may see a decision: whoever raised it, anyone who can approve decisions, and people who can see its business.
create or replace function app.can_see_decision(p_org uuid, p_raised_by uuid, p_business uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and (p_raised_by = app.current_membership(p_org)
    or app.has_permission(p_org, 'decisions.approve')
    or (p_business is not null and app.can_see_business(p_org, p_business)))
$$;
create or replace function app.can_see_decision_id(p_decision uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.decisions d where d.id = p_decision and app.can_see_decision(d.org_id, d.raised_by, d.business_id))
$$;

-- Status rules. Approving, rejecting and deferring need a signed-in person with decisions.approve;
-- an AI review (no signed-in user) can never do it.
create or replace function app.decision_transition() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'in_review') then
      raise exception 'A new decision starts as a draft or in review' using errcode = '23514';
    end if;
    new.chosen_option := null; new.decided_by := null; new.decided_at := null;
    if new.status = 'in_review' then new.review_requested_at := now(); end if;
    return new;
  end if;

  if new.chosen_option is not null and new.chosen_option >= jsonb_array_length(new.options) then
    raise exception 'That option does not exist' using errcode = '23514';
  end if;
  if new.status is distinct from old.status then
    if not ((old.status = 'draft' and new.status in ('in_review', 'withdrawn'))
         or (old.status = 'in_review' and new.status in ('approved', 'rejected', 'deferred', 'withdrawn', 'draft'))
         or (old.status = 'deferred' and new.status in ('in_review', 'approved', 'rejected', 'withdrawn'))) then
      raise exception 'A % decision cannot become %', old.status, new.status using errcode = '23514';
    end if;
    if new.status in ('approved', 'rejected', 'deferred') then
      if auth.uid() is null or not app.has_permission(new.org_id, 'decisions.approve') then
        raise exception 'Only a person who can approve decisions can do that' using errcode = '42501';
      end if;
      new.decided_by := auth.uid();
      new.decided_at := now();
    end if;
    if new.status = 'in_review' then new.review_requested_at := now(); end if;
  elsif old.status in ('approved', 'rejected', 'withdrawn') then
    raise exception 'A % decision is closed', old.status using errcode = '23514';
  end if;
  if new.status = 'rejected' then new.chosen_option := null; end if;
  if new.status in ('draft', 'in_review', 'withdrawn') then
    new.chosen_option := null; new.decided_by := null; new.decided_at := null;
  end if;
  return new;
end $$;
create trigger decisions_transition before insert or update on public.decisions for each row execute function app.decision_transition();

create or replace function app.decision_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.audit(new.org_id, 'decision.raised', 'decision', new.id, jsonb_build_object('title', new.title));
  elsif new.status is distinct from old.status then
    perform app.audit(new.org_id, 'decision.' || new.status, 'decision', new.id,
      jsonb_build_object('title', new.title, 'from', old.status, 'chosen_option', new.chosen_option));
  end if;
  return null;
end $$;
create trigger decisions_audit after insert or update on public.decisions for each row execute function app.decision_audit();

revoke all on function app.can_see_decision(uuid, uuid, uuid), app.can_see_decision_id(uuid), app.decision_transition(), app.decision_audit() from public, anon;
grant execute on function app.can_see_decision(uuid, uuid, uuid), app.can_see_decision_id(uuid) to authenticated;

alter table public.decisions enable row level security;
alter table public.committee_opinions enable row level security;

create policy decisions_read on public.decisions for select to authenticated using (app.can_see_decision(org_id, raised_by, business_id));
create policy decisions_insert on public.decisions for insert to authenticated
  with check (raised_by = app.current_membership(org_id) and (business_id is null or app.can_see_business(org_id, business_id)));
create policy decisions_update on public.decisions for update to authenticated
  using (raised_by = app.current_membership(org_id) or app.has_permission(org_id, 'decisions.approve'))
  with check (business_id is null or app.can_see_business(org_id, business_id));
create policy committee_opinions_read on public.committee_opinions for select to authenticated using (app.can_see_decision_id(decision_id));

revoke all on public.decisions, public.committee_opinions from anon, authenticated;
grant select, insert on public.decisions to authenticated;
grant update (title, question, background, options, deadline, business_id, status, chosen_option, decision_note) on public.decisions to authenticated;
grant select on public.committee_opinions to authenticated;

-- Used by the scheduled review: records one seat's opinion. Not callable by users.
create or replace function app.record_committee_opinion(p_decision uuid, p_opinion jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare d public.decisions; v_id uuid;
begin
  select * into d from public.decisions where id = p_decision;
  if d.id is null then raise exception 'No such decision'; end if;
  if d.status not in ('in_review', 'deferred') then raise exception 'That decision is not in review'; end if;
  insert into public.committee_opinions (org_id, decision_id, seat, stance, recommended_option, summary, reasoning, risks, questions)
  values (d.org_id, d.id, p_opinion ->> 'seat', p_opinion ->> 'stance', nullif(p_opinion ->> 'recommended_option', '')::integer,
    left(p_opinion ->> 'summary', 600), left(p_opinion ->> 'reasoning', 6000),
    coalesce(p_opinion -> 'risks', '[]'::jsonb), coalesce(p_opinion -> 'questions', '[]'::jsonb))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function app.record_committee_opinion(uuid, jsonb) from public, anon, authenticated;
