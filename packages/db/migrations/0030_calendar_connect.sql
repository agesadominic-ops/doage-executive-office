-- Direct Google Calendar and Microsoft Outlook connection (Dominic chose this on 17 Dec).
-- A person signs in to Google or Microsoft once; the app keeps only the refresh token, in Supabase Vault.
--  * Busy times: the calendar-sync Edge Function reads the connected calendar every 15 minutes and stores busy
--    periods only, in the same calendar_busy table the iCal links use, so booking pages skip them.
--  * Invitations: "Schedule a meeting" can send the invite through the host's own Google or Outlook calendar.
--    Google adds a Meet link and Microsoft a Teams link, and the guests get the invite from Google or Microsoft.
--    If that fails, the usual email invitation goes out instead, so nobody is left uninvited.
-- The sign-in itself runs in the calendar-oauth Edge Function. The app's client IDs and secrets are Edge Function
-- secrets (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET), never in the database
-- or the web app.

alter table public.calendar_feeds add column provider text not null default 'ical' check (provider in ('ical', 'google', 'microsoft'));
alter table public.calendar_feeds add column account_email text check (account_email is null or length(account_email) <= 320);
create unique index calendar_feeds_account on public.calendar_feeds (membership_id, provider, lower(account_email)) where provider <> 'ical';
grant select (provider, account_email) on public.calendar_feeds to authenticated;

-- One-time sign-in states. They last 15 minutes and are used once.
create table public.calendar_oauth_states (
  state text primary key check (length(state) >= 48),
  org_id uuid not null references public.organisations (id) on delete cascade,
  membership_id uuid not null,
  provider text not null check (provider in ('google', 'microsoft')),
  expires_at timestamptz not null default now() + interval '15 minutes',
  created_at timestamptz not null default now(),
  foreign key (org_id, membership_id) references public.memberships (org_id, id) on delete cascade
);
alter table public.calendar_oauth_states enable row level security;
revoke all on public.calendar_oauth_states from anon, authenticated;

create or replace function public.start_calendar_connection(p_org uuid, p_provider text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_member uuid := app.current_membership(p_org); v_state text;
begin
  if v_member is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_provider not in ('google', 'microsoft') then raise exception 'Choose Google or Microsoft.' using errcode = '22023'; end if;
  if (select count(*) from public.calendar_feeds where membership_id = v_member) >= 6 then
    raise exception 'You can connect up to six calendars.' using errcode = '22023';
  end if;
  delete from public.calendar_oauth_states where expires_at < now();
  v_state := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.calendar_oauth_states (state, org_id, membership_id, provider) values (v_state, p_org, v_member, p_provider);
  return v_state;
end $$;
revoke all on function public.start_calendar_connection(uuid, text) from public, anon;
grant execute on function public.start_calendar_connection(uuid, text) to authenticated;

-- Used by the calendar-oauth function only. Looks at a state without using it up.
create or replace function app.calendar_oauth_state(p_state text) returns text
language sql stable security definer set search_path = '' as $$
  select provider from public.calendar_oauth_states where state = p_state and expires_at > now()
$$;

-- Used by the calendar-oauth function only, after Google or Microsoft hands back a refresh token.
-- Connecting the same account again replaces its token.
create or replace function app.finish_calendar_connection(p_state text, p_email text, p_refresh text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.calendar_oauth_states; f public.calendar_feeds; v_email text := lower(trim(coalesce(p_email, ''))); v_secret uuid; v_id uuid;
begin
  delete from public.calendar_oauth_states where state = p_state returning * into s;
  if s.state is null or s.expires_at < now() then raise exception 'The sign-in link has expired. Try again.' using errcode = '22023'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+$' then raise exception 'The account did not share its email address.' using errcode = '22023'; end if;
  if coalesce(p_refresh, '') = '' then raise exception 'No lasting access was granted. Try again and accept every permission.' using errcode = '22023'; end if;
  select * into f from public.calendar_feeds
  where membership_id = s.membership_id and provider = s.provider and lower(account_email) = v_email;
  if f.id is not null then
    perform vault.update_secret(f.secret_id, p_refresh);
    update public.calendar_feeds set active = true, last_error = null, last_attempt_at = null where id = f.id;
    v_id := f.id;
  else
    if (select count(*) from public.calendar_feeds where membership_id = s.membership_id) >= 6 then
      raise exception 'You can connect up to six calendars.' using errcode = '22023';
    end if;
    v_secret := vault.create_secret(p_refresh, 'calendar_token:' || gen_random_uuid(), 'Calendar access token');
    insert into public.calendar_feeds (org_id, membership_id, label, host, secret_id, provider, account_email)
    values (s.org_id, s.membership_id, left(v_email, 80),
      case s.provider when 'google' then 'calendar.google.com' else 'outlook.office.com' end, v_secret, s.provider, v_email)
    returning id into v_id;
  end if;
  insert into public.audit_events (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  select s.org_id, 'user', m.user_id, 'calendar.connected', 'calendar_feed', v_id, jsonb_build_object('provider', s.provider)
  from public.memberships m where m.id = s.membership_id;
  perform app.request_calendar_sync();
  return v_id;
end $$;

-- Google and Microsoft sometimes hand out a new refresh token; keep the newest.
create or replace function app.update_calendar_token(p_feed uuid, p_refresh text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_secret uuid;
begin
  if coalesce(p_refresh, '') = '' then return; end if;
  select secret_id into v_secret from public.calendar_feeds where id = p_feed and provider <> 'ical';
  if v_secret is not null then perform vault.update_secret(v_secret, p_refresh); end if;
end $$;

-- Replaces app.calendar_feeds_due for the calendar-sync function: every kind of calendar, with its secret.
create or replace function app.calendar_sources_due(p_limit integer default 20)
returns table (id uuid, provider text, secret text, timezone text) language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select f.id from public.calendar_feeds f
    where f.active and (f.last_attempt_at is null or f.last_attempt_at < now() - interval '14 minutes')
    order by f.last_attempt_at nulls first
    limit p_limit
    for update skip locked
  )
  update public.calendar_feeds f set last_attempt_at = now()
  from due where f.id = due.id
  returning f.id, f.provider, (select s.decrypted_secret from vault.decrypted_secrets s where s.id = f.secret_id),
    coalesce((select o.settings ->> 'timezone' from public.organisations o where o.id = f.org_id), 'Africa/Nairobi');
end $$;

-- Invitations sent through the host's own calendar.
alter table public.meeting_invites add column send_via text not null default 'email' check (send_via in ('email', 'google', 'microsoft'));
alter table public.meeting_invites add column via_feed_id uuid;
alter table public.meeting_invites add constraint meeting_invites_via_feed foreign key (org_id, via_feed_id)
  references public.calendar_feeds (org_id, id) on delete set null (via_feed_id);
alter table public.meeting_invites add column online_link text check (online_link is null or length(online_link) <= 1000);
alter table public.meeting_invites add column external_event_id text check (external_event_id is null or length(external_event_id) <= 1024);
alter table public.meeting_invites add column push_state text not null default 'none'
  check (push_state in ('none', 'pending', 'done', 'failed', 'cancel_pending', 'cancelled'));
alter table public.meeting_invites add column push_error text check (push_error is null or length(push_error) <= 500);
alter table public.meeting_invites add column push_attempted_at timestamptz;
revoke select on public.meeting_invites from authenticated;
grant select (id, org_id, host_membership_id, business_id, title, starts_at, ends_at, timezone, location, agenda, guests, status,
  cancelled_at, created_by, created_at, updated_at, send_via, online_link, push_state, push_error) on public.meeting_invites to authenticated;

drop function public.schedule_meeting(uuid, text, timestamptz, integer, jsonb, text, text, uuid, text);
-- p_guests: [{"name": "...", "email": "..."}]; p_send_via: 'email', 'google' or 'microsoft'.
create function public.schedule_meeting(p_org uuid, p_title text, p_start timestamptz, p_minutes integer, p_guests jsonb,
  p_location text default null, p_agenda text default null, p_business uuid default null, p_timezone text default 'Africa/Nairobi',
  p_send_via text default 'email')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_member uuid := app.current_membership(p_org); v_id uuid; v_guests jsonb; g jsonb; v_feed uuid;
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
  p_send_via := coalesce(p_send_via, 'email');
  if p_send_via not in ('email', 'google', 'microsoft') then raise exception 'Choose how to send the invite.' using errcode = '22023'; end if;
  if p_send_via <> 'email' then
    select f.id into v_feed from public.calendar_feeds f
    where f.membership_id = v_member and f.provider = p_send_via and f.active
    order by (f.last_error is null) desc, f.created_at limit 1;
    if v_feed is null then
      raise exception 'Connect your % calendar first, under Settings, Calendars.', case p_send_via when 'google' then 'Google' else 'Outlook' end using errcode = '22023';
    end if;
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
  insert into public.meeting_invites (org_id, host_membership_id, business_id, title, starts_at, ends_at, timezone, location, agenda, guests,
    send_via, via_feed_id, push_state)
  values (p_org, v_member, p_business, trim(p_title), p_start, p_start + make_interval(mins => p_minutes), p_timezone,
    nullif(trim(coalesce(p_location, '')), ''), nullif(trim(coalesce(p_agenda, '')), ''), v_guests,
    p_send_via, v_feed, case when p_send_via = 'email' then 'none' else 'pending' end)
  returning id into v_id;
  if p_send_via = 'email' then
    perform app.meeting_invite_emails(v_id, false);
  else
    perform app.request_calendar_sync();
  end if;
  perform app.audit(p_org, 'meeting.scheduled', 'meeting_invite', v_id,
    jsonb_build_object('title', trim(p_title), 'guests', jsonb_array_length(v_guests), 'send_via', p_send_via));
  return v_id;
end $$;
revoke all on function public.schedule_meeting(uuid, text, timestamptz, integer, jsonb, text, text, uuid, text, text) from public, anon;
grant execute on function public.schedule_meeting(uuid, text, timestamptz, integer, jsonb, text, text, uuid, text, text) to authenticated;

create or replace function public.cancel_scheduled_meeting(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.meeting_invites;
begin
  select * into i from public.meeting_invites where id = p_invite for update;
  if i.id is null or i.host_membership_id is distinct from app.current_membership(i.org_id) then
    raise exception 'Not found' using errcode = '42501';
  end if;
  if i.status = 'cancelled' then return; end if;
  if i.push_state in ('pending', 'done') then
    -- The calendar sends the cancellation (or, if the event was never made, nothing needs to go out).
    update public.meeting_invites set status = 'cancelled', cancelled_at = now(), push_state = 'cancel_pending', push_attempted_at = null where id = i.id;
    perform app.request_calendar_sync();
  else
    update public.meeting_invites set status = 'cancelled', cancelled_at = now() where id = i.id;
    perform app.meeting_invite_emails(i.id, true);
  end if;
  perform app.audit(i.org_id, 'meeting.cancelled', 'meeting_invite', i.id, jsonb_build_object('title', i.title));
end $$;

-- Used by the calendar-sync function: invitations to create or cancel in the host's calendar.
create or replace function app.meeting_pushes_due(p_limit integer default 10) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  with due as (
    select i.id from public.meeting_invites i
    where i.push_state in ('pending', 'cancel_pending')
      and (i.push_attempted_at is null or i.push_attempted_at < now() - interval '10 minutes')
    order by i.created_at
    limit p_limit
    for update skip locked
  ), marked as (
    update public.meeting_invites i set push_attempted_at = now() from due where i.id = due.id returning i.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'action', case when m.push_state = 'pending' then 'create' else 'cancel' end,
    'title', m.title, 'starts_at', m.starts_at, 'ends_at', m.ends_at, 'timezone', m.timezone,
    'location', m.location, 'agenda', m.agenda, 'guests', m.guests, 'event_id', m.external_event_id,
    'organisation_name', o.name,
    'feed_id', f.id, 'provider', f.provider,
    'token', (select s.decrypted_secret from vault.decrypted_secrets s where s.id = f.secret_id))), '[]'::jsonb)
  into v
  from marked m
  join public.organisations o on o.id = m.org_id
  left join public.calendar_feeds f on f.id = m.via_feed_id;
  return v;
end $$;

-- Records the outcome. When the calendar could not send it, the usual email goes out instead.
create or replace function app.record_meeting_push(p_invite uuid, p_ok boolean, p_event_id text default null, p_link text default null, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.meeting_invites;
begin
  select * into i from public.meeting_invites where id = p_invite for update;
  if i.id is null then return; end if;
  if i.push_state = 'pending' then
    if p_ok then
      update public.meeting_invites set push_state = 'done', push_error = null, external_event_id = left(p_event_id, 1024),
        online_link = case when p_link ~* '^https://' then left(p_link, 1000) end,
        location = coalesce(location, case when p_link ~* '^https://' then left(p_link, 500) end)
      where id = i.id;
    else
      update public.meeting_invites set push_state = 'failed', push_error = left(coalesce(p_error, 'The calendar did not accept the meeting.'), 500) where id = i.id;
      perform app.meeting_invite_emails(i.id, false);
    end if;
  elsif i.push_state = 'cancel_pending' then
    if p_ok and p_event_id is not null and i.external_event_id is null then
      -- Created just as it was cancelled: cancel it on the next run.
      update public.meeting_invites set external_event_id = left(p_event_id, 1024), push_attempted_at = null where id = i.id;
    elsif p_ok then
      update public.meeting_invites set push_state = 'cancelled', push_error = null where id = i.id;
    else
      update public.meeting_invites set push_state = 'failed', push_error = left(coalesce(p_error, 'The calendar did not cancel the meeting.'), 500) where id = i.id;
      perform app.meeting_invite_emails(i.id, true);
    end if;
  end if;
end $$;

revoke all on function app.calendar_oauth_state(text), app.finish_calendar_connection(text, text, text), app.update_calendar_token(uuid, text),
  app.calendar_sources_due(integer), app.meeting_pushes_due(integer), app.record_meeting_push(uuid, boolean, text, text, text)
  from public, anon, authenticated;
