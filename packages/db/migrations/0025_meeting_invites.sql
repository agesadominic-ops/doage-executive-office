-- Schedule a meeting with anyone (Dominic, 16 Dec): the executive picks people, a time and a place; each person
-- gets an email invitation with a calendar file (METHOD:REQUEST, so Gmail and Outlook show it as an invitation),
-- sent from the organisation's sending mailbox. The time then counts as busy on the executive's booking pages.
-- Cancelling sends a cancellation that removes it from everyone's calendar.

create table public.meeting_invites (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  host_membership_id uuid not null,
  business_id uuid,
  title text not null check (length(trim(title)) between 2 and 200),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  timezone text not null default 'Africa/Nairobi',
  location text check (location is null or length(location) <= 500),
  agenda text check (agenda is null or length(agenda) <= 4000),
  guests jsonb not null check (jsonb_typeof(guests) = 'array' and jsonb_array_length(guests) between 1 and 20),
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  cancelled_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '12 hours'),
  unique (org_id, id),
  foreign key (org_id, host_membership_id) references public.memberships (org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id)
);
create index meeting_invites_host on public.meeting_invites (host_membership_id, starts_at);
create trigger meeting_invites_touch before update on public.meeting_invites for each row execute function app.touch_updated_at();

alter table public.meeting_invites enable row level security;
create policy meeting_invites_read on public.meeting_invites for select to authenticated
  using (host_membership_id = app.current_membership(org_id));
revoke all on public.meeting_invites from anon, authenticated;
grant select on public.meeting_invites to authenticated;

alter table public.outbound_emails drop constraint outbound_emails_kind_check;
alter table public.outbound_emails add constraint outbound_emails_kind_check check (kind in ('invitation', 'booking_received',
  'booking_confirmed', 'booking_declined', 'booking_cancelled', 'booking_request_host', 'booking_cancelled_host', 'booking_calendar_host',
  'meeting_invite', 'meeting_invite_cancelled', 'meeting_invite_host'));

create or replace function app.meeting_invite_payload(i public.meeting_invites) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('invite_id', i.id, 'title', i.title, 'starts_at', i.starts_at, 'ends_at', i.ends_at,
    'timezone', i.timezone, 'location', i.location, 'agenda', i.agenda, 'guests', i.guests,
    'host_name', coalesce(nullif(pr.full_name, ''), pr.email), 'host_email', pr.email,
    'organisation_name', o.name)
  from public.memberships m
  join public.profiles pr on pr.id = m.user_id
  join public.organisations o on o.id = i.org_id
  where m.id = i.host_membership_id
$$;

create or replace function app.meeting_invite_emails(p_invite uuid, p_cancel boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.meeting_invites; v jsonb; g jsonb;
begin
  select * into i from public.meeting_invites where id = p_invite;
  v := app.meeting_invite_payload(i);
  for g in select * from jsonb_array_elements(i.guests) loop
    perform app.enqueue_email(i.org_id, case when p_cancel then 'meeting_invite_cancelled' else 'meeting_invite' end,
      g ->> 'email', v || jsonb_build_object('guest_name', g ->> 'name', 'guest_email', g ->> 'email'), 'meeting_invite', i.id);
  end loop;
  if v ->> 'host_email' is not null then
    perform app.enqueue_email(i.org_id, 'meeting_invite_host', v ->> 'host_email', v || jsonb_build_object('action', case when p_cancel then 'cancelled' else 'scheduled' end), 'meeting_invite', i.id);
  end if;
end $$;
revoke all on function app.meeting_invite_payload(public.meeting_invites), app.meeting_invite_emails(uuid, boolean) from public, anon, authenticated;

-- p_guests: [{"name": "...", "email": "..."}]
create or replace function public.schedule_meeting(p_org uuid, p_title text, p_start timestamptz, p_minutes integer, p_guests jsonb,
  p_location text default null, p_agenda text default null, p_business uuid default null, p_timezone text default 'Africa/Nairobi')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_member uuid := app.current_membership(p_org); v_id uuid; v_guests jsonb; g jsonb;
begin
  if v_member is null or not app.has_permission(p_org, 'agenda.manage') then
    raise exception 'You do not have permission to schedule meetings.' using errcode = '42501';
  end if;
  if p_business is not null and not app.can_see_business(p_org, p_business) then raise exception 'That business was not found.' using errcode = '22023'; end if;
  if p_start < now() - interval '5 minutes' then raise exception 'Choose a time that has not passed.' using errcode = '22023'; end if;
  if p_minutes is null or p_minutes not between 5 and 720 then raise exception 'A meeting can last from 5 minutes to 12 hours.' using errcode = '22023'; end if;
  if jsonb_typeof(p_guests) <> 'array' or jsonb_array_length(p_guests) not between 1 and 20 then
    raise exception 'Invite between 1 and 20 people.' using errcode = '22023';
  end if;
  v_guests := '[]'::jsonb;
  for g in select * from jsonb_array_elements(p_guests) loop
    if coalesce(g ->> 'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'Check the email address %.', coalesce(g ->> 'email', '(blank)') using errcode = '22023';
    end if;
    if not v_guests @> jsonb_build_array(jsonb_build_object('email', lower(trim(g ->> 'email')))) then
      v_guests := v_guests || jsonb_build_array(jsonb_build_object('name', left(nullif(trim(coalesce(g ->> 'name', '')), ''), 120), 'email', lower(trim(g ->> 'email'))));
    end if;
  end loop;
  if (select count(*) from public.meeting_invites where org_id = p_org and created_at > now() - interval '1 day') >= 50 then
    raise exception 'No more than 50 meetings can be scheduled a day.' using errcode = '22023';
  end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then p_timezone := 'Africa/Nairobi'; end if;
  insert into public.meeting_invites (org_id, host_membership_id, business_id, title, starts_at, ends_at, timezone, location, agenda, guests)
  values (p_org, v_member, p_business, trim(p_title), p_start, p_start + make_interval(mins => p_minutes), p_timezone,
    nullif(trim(coalesce(p_location, '')), ''), nullif(trim(coalesce(p_agenda, '')), ''), v_guests)
  returning id into v_id;
  perform app.meeting_invite_emails(v_id, false);
  perform app.audit(p_org, 'meeting.scheduled', 'meeting_invite', v_id, jsonb_build_object('title', trim(p_title), 'guests', jsonb_array_length(v_guests)));
  return v_id;
end $$;

create or replace function public.cancel_scheduled_meeting(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.meeting_invites;
begin
  select * into i from public.meeting_invites where id = p_invite for update;
  if i.id is null or i.host_membership_id is distinct from app.current_membership(i.org_id) then
    raise exception 'Not found' using errcode = '42501';
  end if;
  if i.status = 'cancelled' then return; end if;
  update public.meeting_invites set status = 'cancelled', cancelled_at = now() where id = i.id;
  perform app.meeting_invite_emails(i.id, true);
  perform app.audit(i.org_id, 'meeting.cancelled', 'meeting_invite', i.id, jsonb_build_object('title', i.title));
end $$;
revoke all on function public.schedule_meeting(uuid, text, timestamptz, integer, jsonb, text, text, uuid, text), public.cancel_scheduled_meeting(uuid) from public, anon;
grant execute on function public.schedule_meeting(uuid, text, timestamptz, integer, jsonb, text, text, uuid, text), public.cancel_scheduled_meeting(uuid) to authenticated;

-- Scheduled meetings count as busy on the host's booking pages.
do $$
declare v_def text; v_anchor text := 'and not exists (select 1 from public.booking_blocks k';
begin
  v_def := pg_get_functiondef('public.booking_slots(uuid, date, integer)'::regprocedure);
  if position('meeting_invites' in v_def) = 0 then
    if position(v_anchor in v_def) = 0 then raise exception 'booking_slots is not the expected version'; end if;
    v_def := replace(v_def, v_anchor,
      'and not exists (select 1 from public.meeting_invites mi' || chr(10)
      || '      where mi.host_membership_id = p.owner_membership_id and mi.status = ''scheduled''' || chr(10)
      || '        and tstzrange(mi.starts_at, mi.ends_at) && tstzrange(c.start_at - make_interval(mins => t.buffer_before_min),' || chr(10)
      || '          c.start_at + make_interval(mins => t.duration_min + t.buffer_after_min)))' || chr(10)
      || '    ' || v_anchor);
    execute v_def;
  end if;
end $$;
