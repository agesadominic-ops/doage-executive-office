-- Decision Room made simple (Dominic, 17 Dec): write what is on your mind, with no options needed, and
-- attach photos or files. The committee reads it at the next review, proposes the options itself and gives
-- each seat's view. "Done" closes a request that only needed advice. A closed item can go back to the
-- committee ("Ask again").

alter table public.decisions drop constraint decisions_question_check;
alter table public.decisions add constraint decisions_question_check check (length(trim(question)) between 3 and 8000);
alter table public.decisions drop constraint decisions_options_check;
alter table public.decisions add constraint decisions_options_check check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) <= 6);
alter table public.decisions alter column options set default '[]'::jsonb;
alter table public.decisions drop constraint decisions_status_check;
alter table public.decisions add constraint decisions_status_check
  check (status in ('draft', 'in_review', 'approved', 'rejected', 'deferred', 'withdrawn', 'noted'));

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
         or (old.status = 'in_review' and new.status in ('approved', 'rejected', 'deferred', 'withdrawn', 'draft', 'noted'))
         or (old.status = 'deferred' and new.status in ('in_review', 'approved', 'rejected', 'withdrawn', 'noted'))
         or (old.status in ('approved', 'rejected', 'withdrawn', 'noted') and new.status = 'in_review')) then
      raise exception 'A % decision cannot become %', old.status, new.status using errcode = '23514';
    end if;
    if new.status in ('approved', 'rejected', 'deferred') then
      if auth.uid() is null or not app.has_permission(new.org_id, 'decisions.approve') then
        raise exception 'Only a person who can approve decisions can do that' using errcode = '42501';
      end if;
      new.decided_by := auth.uid();
      new.decided_at := now();
    end if;
    if new.status = 'noted' then
      if auth.uid() is null then raise exception 'Only a person can close this' using errcode = '42501'; end if;
      new.chosen_option := null; new.decided_by := auth.uid(); new.decided_at := now();
    end if;
    if new.status = 'in_review' then new.review_requested_at := now(); end if;
  elsif old.status in ('approved', 'rejected', 'withdrawn', 'noted') then
    raise exception 'A % decision is closed', old.status using errcode = '23514';
  end if;
  if new.status = 'rejected' then new.chosen_option := null; end if;
  if new.status in ('draft', 'in_review', 'withdrawn') then
    new.chosen_option := null; new.decided_by := null; new.decided_at := null;
  end if;
  return new;
end $$;

-- The review proposes options when the person gave none.
create or replace function app.set_decision_options(p_decision uuid, p_options jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.decisions; v jsonb := '[]'::jsonb; o jsonb;
begin
  select * into d from public.decisions where id = p_decision;
  if d.id is null then raise exception 'No such decision'; end if;
  if d.status not in ('in_review', 'deferred') then raise exception 'That decision is not in review'; end if;
  if jsonb_array_length(d.options) > 0 then return; end if;
  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) not between 2 and 6 then
    raise exception 'Give between two and six options';
  end if;
  for o in select * from jsonb_array_elements(p_options) loop
    v := v || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('label', left(o ->> 'label', 200), 'detail', left(o ->> 'detail', 1000))));
  end loop;
  update public.decisions set options = v where id = d.id;
end $$;
revoke all on function app.set_decision_options(uuid, jsonb) from public, anon, authenticated;

-- Photos and files attached to a request.
create table public.decision_files (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  decision_id uuid not null,
  name text not null check (length(name) between 1 and 255),
  mime text not null check (length(mime) <= 120),
  size_bytes integer not null check (size_bytes between 1 and 20971520),
  storage_path text not null unique check (storage_path like org_id::text || '/' || decision_id::text || '/%'),
  content_text text check (content_text is null or length(content_text) <= 200000),
  uploaded_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  foreign key (org_id, decision_id) references public.decisions (org_id, id) on delete cascade
);
create index decision_files_decision on public.decision_files (decision_id);
alter table public.decision_files enable row level security;
create policy decision_files_read on public.decision_files for select to authenticated using (app.can_see_decision_id(decision_id));
create policy decision_files_insert on public.decision_files for insert to authenticated
  with check (uploaded_by = auth.uid() and exists (select 1 from public.decisions d
    where d.id = decision_id and d.org_id = decision_files.org_id and d.raised_by = app.current_membership(d.org_id)));
revoke all on public.decision_files from anon, authenticated;
grant select, insert on public.decision_files to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('decision-files', 'decision-files', false, 20971520)
on conflict (id) do nothing;
create policy decision_files_object_read on storage.objects for select to authenticated
  using (bucket_id = 'decision-files' and exists (select 1 from public.decision_files f where f.storage_path = storage.objects.name));
create policy decision_files_object_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'decision-files' and exists (select 1 from public.decision_files f
    where f.storage_path = storage.objects.name and f.uploaded_by = auth.uid()));
