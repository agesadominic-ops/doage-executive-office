-- Meeting notetaker (free route, agreed with Dominic 16 Dec): a meeting is captured in the browser (live
-- transcription while it runs, including calls on speaker) or added afterwards as a transcript (pasted, or a
-- .txt/.vtt/.srt export from Meet, Zoom or Teams). The Executive Assistant's scheduled review then writes the
-- notes: summary, decisions, action items and promises. Action items go on the agenda and promises into the
-- commitments register, each linked back to the meeting. A meeting-bot service can be added later as one more
-- source without changing this table.
-- Visibility follows the Knowledge Centre: private meetings are the creator's alone; shared ones follow their business.

create table public.meetings (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  title text not null check (length(trim(title)) between 2 and 200),
  held_at timestamptz not null default now(),
  duration_minutes integer check (duration_minutes is null or duration_minutes between 0 and 1440),
  participants text check (participants is null or length(participants) <= 2000),
  source text not null check (source in ('live', 'upload', 'paste')),
  transcript text not null check (length(transcript) between 20 and 400000),
  visibility text not null default 'private' check (visibility in ('private', 'shared')),
  status text not null default 'awaiting_notes' check (status in ('awaiting_notes', 'notes_ready')),
  summary text check (summary is null or length(summary) <= 8000),
  key_points jsonb not null default '[]' check (jsonb_typeof(key_points) = 'array'),
  decisions jsonb not null default '[]' check (jsonb_typeof(decisions) = 'array'),
  action_items jsonb not null default '[]' check (jsonb_typeof(action_items) = 'array'),
  open_questions jsonb not null default '[]' check (jsonb_typeof(open_questions) = 'array'),
  notes_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A')
    || setweight(to_tsvector('english', coalesce(participants, '') || ' ' || coalesce(summary, '')), 'B')
    || setweight(to_tsvector('english', left(transcript, 100000)), 'C')
  ) stored,
  unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);
create index meetings_org on public.meetings (org_id, held_at desc);
create index meetings_search on public.meetings using gin (search);
create index meetings_awaiting on public.meetings (status, created_at) where status = 'awaiting_notes';
create trigger meetings_touch before update on public.meetings for each row execute function app.touch_updated_at();

alter table public.meetings enable row level security;
create policy meetings_read on public.meetings for select to authenticated
  using (app.can_see_knowledge(org_id, business_id, visibility, created_by));
create policy meetings_insert on public.meetings for insert to authenticated
  with check (created_by = auth.uid() and app.is_member(org_id)
    and (business_id is null or app.can_see_business(org_id, business_id)));
create policy meetings_update on public.meetings for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid() and (business_id is null or app.can_see_business(org_id, business_id)));
create policy meetings_delete on public.meetings for delete to authenticated using (created_by = auth.uid());

revoke all on public.meetings from anon, authenticated;
grant select, insert, delete on public.meetings to authenticated;
-- People edit the details; the notes themselves come only from the review.
grant update (title, business_id, held_at, duration_minutes, participants, visibility) on public.meetings to authenticated;

create or replace function app.meeting_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.audit(new.org_id, 'meeting.added', 'meeting', new.id, jsonb_build_object('title', new.title, 'source', new.source));
  elsif tg_op = 'DELETE' then
    perform app.audit(old.org_id, 'meeting.deleted', 'meeting', old.id, jsonb_build_object('title', old.title));
  elsif new.status = 'notes_ready' and old.status <> 'notes_ready' then
    perform app.audit(new.org_id, 'meeting.notes_ready', 'meeting', new.id, jsonb_build_object('title', new.title));
  end if;
  return null;
end $$;
revoke all on function app.meeting_audit() from public, anon, authenticated;
create trigger meetings_audit after insert or update or delete on public.meetings for each row execute function app.meeting_audit();

-- Tasks and promises from a meeting point back to it.
alter table public.commitments add column meeting_id uuid;
alter table public.commitments add constraint commitments_meeting_fk
  foreign key (org_id, meeting_id) references public.meetings (org_id, id) on delete set null (meeting_id);

-- Used by the scheduled review. Not callable by users.
-- p_notes: summary (text), key_points, decisions, open_questions (arrays of strings),
-- action_items (array of {title, owner, due_date}) and commitments (array of {direction: mine|theirs,
-- description, counterpart, due_date}). "mine" means promised by the person who recorded the meeting.
create or replace function app.record_meeting_notes(p_meeting uuid, p_notes jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.meetings; v_owner uuid; a jsonb; c jsonb; v_due date;
begin
  select * into m from public.meetings where id = p_meeting for update;
  if m.id is null then raise exception 'No such meeting'; end if;
  if m.status = 'notes_ready' then raise exception 'Notes already recorded for this meeting'; end if;
  select id into v_owner from public.memberships where org_id = m.org_id and user_id = m.created_by;

  update public.meetings set
    summary = left(p_notes ->> 'summary', 8000),
    key_points = coalesce(p_notes -> 'key_points', '[]'),
    decisions = coalesce(p_notes -> 'decisions', '[]'),
    action_items = coalesce(p_notes -> 'action_items', '[]'),
    open_questions = coalesce(p_notes -> 'open_questions', '[]'),
    status = 'notes_ready', notes_at = now()
  where id = m.id;

  if v_owner is null then return; end if;
  for a in select * from jsonb_array_elements(coalesce(p_notes -> 'action_items', '[]')) loop
    continue when jsonb_typeof(a) <> 'object' or length(trim(coalesce(a ->> 'title', ''))) < 2;
    v_due := case when (a ->> 'due_date') ~ '^\d{4}-\d{2}-\d{2}$' then (a ->> 'due_date')::date end;
    insert into public.action_items (org_id, business_id, title, description, owner_type, owner_membership_id, owner_label,
      due_date, source_type, source_id, created_by)
    values (m.org_id, m.business_id, left(a ->> 'title', 300), 'From the meeting "' || m.title || '" on '
      || to_char(m.held_at at time zone 'Africa/Nairobi', 'DD Mon YYYY') || '.', 'human', v_owner,
      left(nullif(a ->> 'owner', ''), 120), v_due, 'meeting', m.id, m.created_by);
  end loop;
  for c in select * from jsonb_array_elements(coalesce(p_notes -> 'commitments', '[]')) loop
    continue when jsonb_typeof(c) <> 'object' or coalesce(c ->> 'direction', '') not in ('mine', 'theirs')
      or length(trim(coalesce(c ->> 'description', ''))) < 2;
    v_due := case when (c ->> 'due_date') ~ '^\d{4}-\d{2}-\d{2}$' then (c ->> 'due_date')::date end;
    insert into public.commitments (org_id, owner_membership_id, business_id, meeting_id, direction, description, counterpart,
      due_date, detected_by, created_by)
    values (m.org_id, v_owner, m.business_id, m.id, c ->> 'direction', left(c ->> 'description', 500),
      left(nullif(c ->> 'counterpart', ''), 200), v_due, 'ai', null);
  end loop;
end $$;
revoke all on function app.record_meeting_notes(uuid, jsonb) from public, anon, authenticated;
