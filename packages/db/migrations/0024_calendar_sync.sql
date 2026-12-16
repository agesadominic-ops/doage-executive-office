-- Calendar sync, free route (agreed with Dominic 16 Dec): each person adds their calendars' private iCal links
-- (Google, Outlook / Microsoft 365, cPanel or any other). The calendar-sync Edge Function reads them every
-- 15 minutes and keeps only busy periods (no titles, places or attendees). Booking pages never offer a time
-- that overlaps a busy period of the page's owner. The links are secrets: they live in Supabase Vault, and only
-- the host name is shown back. Confirmed and cancelled bookings email the host a calendar file (see mail-send).

create table public.calendar_feeds (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  membership_id uuid not null,
  label text not null check (length(trim(label)) between 1 and 80),
  host text not null check (length(host) between 3 and 255),
  secret_id uuid not null,
  active boolean not null default true,
  last_synced_at timestamptz,
  last_attempt_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 500),
  busy_count integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, membership_id) references public.memberships (org_id, id) on delete cascade
);
create trigger calendar_feeds_touch before update on public.calendar_feeds for each row execute function app.touch_updated_at();

create table public.calendar_busy (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  feed_id uuid not null,
  membership_id uuid not null,
  busy tstzrange not null check (not isempty(busy)),
  all_day boolean not null default false,
  foreign key (org_id, feed_id) references public.calendar_feeds (org_id, id) on delete cascade
);
create index calendar_busy_member on public.calendar_busy using gist (membership_id, busy);
create index calendar_busy_feed on public.calendar_busy (feed_id);

-- A vault secret goes when its feed goes.
create or replace function app.calendar_feed_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end $$;
revoke all on function app.calendar_feed_cleanup() from public, anon, authenticated;
create trigger calendar_feeds_cleanup after delete on public.calendar_feeds for each row execute function app.calendar_feed_cleanup();

alter table public.calendar_feeds enable row level security;
alter table public.calendar_busy enable row level security;
create policy calendar_feeds_own on public.calendar_feeds for select to authenticated
  using (membership_id = app.current_membership(org_id));
create policy calendar_busy_own on public.calendar_busy for select to authenticated
  using (membership_id = app.current_membership(org_id));
revoke all on public.calendar_feeds, public.calendar_busy from anon, authenticated;
grant select (id, org_id, membership_id, label, host, active, last_synced_at, last_attempt_at, last_error, busy_count, created_at)
  on public.calendar_feeds to authenticated;
grant select on public.calendar_busy to authenticated;

-- Wakes the calendar-sync function (same shared secret as mail-sync).
create or replace function app.request_calendar_sync() returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_token text;
begin
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then return; end if;
  select replace(decrypted_secret, '/mail-sync', '/calendar-sync') into v_url from vault.decrypted_secrets where name = 'mail_sync_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'mail_sync_token';
  if v_url is null or v_token is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 120000)'
    using v_url, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'x-sync-token', v_token);
end $$;
revoke all on function app.request_calendar_sync() from public, anon, authenticated;

-- People add and remove their own calendars.
create or replace function public.add_calendar_feed(p_org uuid, p_label text, p_url text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_member uuid := app.current_membership(p_org); v_url text := trim(p_url); v_host text; v_secret uuid; v_id uuid;
begin
  if v_member is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if v_url ~* '^webcals?://' then v_url := regexp_replace(v_url, '^webcals?://', 'https://', 'i'); end if;
  if v_url !~* '^https://[^/\s?#]+[^\s]*$' or length(v_url) > 2000 then
    raise exception 'Paste the calendar''s private address. It starts with https:// or webcal://.' using errcode = '22023';
  end if;
  v_host := lower(substring(v_url from '^https://(?:[^@/]*@)?([^/:?#]+)'));
  if v_host is null or v_host !~ '\.[a-z]{2,}$' or v_host ~ '^(localhost|[0-9.]+)$' then
    raise exception 'That address does not look like an online calendar.' using errcode = '22023';
  end if;
  if (select count(*) from public.calendar_feeds where membership_id = v_member) >= 6 then
    raise exception 'You can connect up to six calendars.' using errcode = '22023';
  end if;
  v_secret := vault.create_secret(v_url, 'calendar_feed:' || gen_random_uuid(), 'Private calendar address');
  insert into public.calendar_feeds (org_id, membership_id, label, host, secret_id)
  values (p_org, v_member, left(trim(coalesce(nullif(p_label, ''), v_host)), 80), v_host, v_secret)
  returning id into v_id;
  perform app.audit(p_org, 'calendar.connected', 'calendar_feed', v_id, jsonb_build_object('host', v_host));
  perform app.request_calendar_sync();
  return v_id;
end $$;

create or replace function public.remove_calendar_feed(p_feed uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.calendar_feeds;
begin
  select * into f from public.calendar_feeds where id = p_feed;
  if f.id is null or f.membership_id is distinct from app.current_membership(f.org_id) then
    raise exception 'Not found' using errcode = '42501';
  end if;
  delete from public.calendar_feeds where id = f.id;
  perform app.audit(f.org_id, 'calendar.disconnected', 'calendar_feed', f.id, jsonb_build_object('host', f.host));
end $$;

create or replace function public.sync_my_calendars(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if app.current_membership(p_org) is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.calendar_feeds set last_attempt_at = null where membership_id = app.current_membership(p_org);
  perform app.request_calendar_sync();
end $$;
revoke all on function public.add_calendar_feed(uuid, text, text), public.remove_calendar_feed(uuid), public.sync_my_calendars(uuid) from public, anon;
grant execute on function public.add_calendar_feed(uuid, text, text), public.remove_calendar_feed(uuid), public.sync_my_calendars(uuid) to authenticated;

-- Used by the calendar-sync function. Not callable by users.
create or replace function app.calendar_feeds_due(p_limit integer default 20)
returns table (id uuid, url text, timezone text) language plpgsql security definer set search_path = '' as $$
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
  returning f.id, (select s.decrypted_secret from vault.decrypted_secrets s where s.id = f.secret_id),
    coalesce((select o.settings ->> 'timezone' from public.organisations o where o.id = f.org_id), 'Africa/Nairobi');
end $$;

-- Replaces a feed's busy periods (p_busy: [{"start", "end", "allDay"}]). On error the last good copy is kept.
create or replace function app.record_calendar_sync(p_feed uuid, p_busy jsonb, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.calendar_feeds;
begin
  select * into f from public.calendar_feeds where id = p_feed;
  if f.id is null then return; end if;
  if p_error is not null then
    update public.calendar_feeds set last_error = left(p_error, 500) where id = f.id;
    return;
  end if;
  delete from public.calendar_busy where feed_id = f.id;
  insert into public.calendar_busy (org_id, feed_id, membership_id, busy, all_day)
  select f.org_id, f.id, f.membership_id, tstzrange((b ->> 'start')::timestamptz, (b ->> 'end')::timestamptz), coalesce((b ->> 'allDay')::boolean, false)
  from jsonb_array_elements(coalesce(p_busy, '[]')) b
  where (b ->> 'end')::timestamptz > (b ->> 'start')::timestamptz
  limit 20000;
  update public.calendar_feeds set last_synced_at = now(), last_error = null,
    busy_count = (select count(*) from public.calendar_busy where feed_id = f.id) where id = f.id;
end $$;
revoke all on function app.calendar_feeds_due(integer), app.record_calendar_sync(uuid, jsonb, text) from public, anon, authenticated;

-- Booking pages skip the owner's busy periods (buffers included). book_meeting checks the same slots.
do $$
declare v_def text; v_anchor text := 'and not exists (select 1 from public.booking_blocks k';
begin
  v_def := pg_get_functiondef('public.booking_slots(uuid, date, integer)'::regprocedure);
  if position('calendar_busy' in v_def) = 0 then
    if position(v_anchor in v_def) = 0 then raise exception 'booking_slots is not the expected version'; end if;
    v_def := replace(v_def, v_anchor,
      'and not exists (select 1 from public.calendar_busy cb' || chr(10)
      || '      where cb.membership_id = p.owner_membership_id and cb.busy && tstzrange(c.start_at - make_interval(mins => t.buffer_before_min),' || chr(10)
      || '        c.start_at + make_interval(mins => t.duration_min + t.buffer_after_min)))' || chr(10)
      || '    ' || v_anchor);
    execute v_def;
  end if;
end $$;

-- The host gets a calendar file when they confirm or cancel a booking themselves.
alter table public.outbound_emails drop constraint outbound_emails_kind_check;
alter table public.outbound_emails add constraint outbound_emails_kind_check check (kind in ('invitation', 'booking_received',
  'booking_confirmed', 'booking_declined', 'booking_cancelled', 'booking_request_host', 'booking_cancelled_host', 'booking_calendar_host'));

create or replace function app.booking_status_emails() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if new.status is not distinct from old.status then return null; end if;
  v := app.booking_email_payload(new);
  if new.status = 'cancelled' and new.decided_by is null then
    if v ->> 'host_email' is not null then
      perform app.enqueue_email(new.org_id, 'booking_cancelled_host', v ->> 'host_email', v, 'booking', new.id);
    end if;
  elsif new.status in ('confirmed', 'declined', 'cancelled') then
    perform app.enqueue_email(new.org_id, 'booking_' || new.status, new.guest_email, v, 'booking', new.id);
    if new.status in ('confirmed', 'cancelled') and v ->> 'host_email' is not null then
      perform app.enqueue_email(new.org_id, 'booking_calendar_host', v ->> 'host_email', v || jsonb_build_object('action', new.status), 'booking', new.id);
    end if;
  end if;
  return null;
end $$;

-- Read every 15 minutes.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'calendar-sync';
    perform cron.schedule('calendar-sync', '*/15 * * * *',
      $q$select app.request_calendar_sync() where exists (select 1 from public.calendar_feeds where active)$q$);
  end if;
end $$;
