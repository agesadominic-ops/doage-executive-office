-- Executive Booking: public booking pages with meeting types, weekly availability, busy blocks and
-- requests that the executive confirms. Guests never touch tables: they use four functions that
-- expose only what a booking page shows. Double booking is impossible: an exclusion constraint
-- rejects overlapping holds for the same host, including buffers, even under concurrent requests.
-- Calendar sync and video links come later; until then the location says how the meeting happens.

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

create table public.booking_pages (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  owner_membership_id uuid not null,
  slug text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$'),
  title text not null check (length(trim(title)) between 2 and 120),
  intro text check (intro is null or length(intro) <= 2000),
  timezone text not null default 'Africa/Nairobi',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id),
  foreign key (org_id, owner_membership_id) references public.memberships (org_id, id) on delete cascade
);
create trigger booking_pages_touch before update on public.booking_pages for each row execute function app.touch_updated_at();

create or replace function app.check_timezone() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Unknown time zone %', new.timezone using errcode = '23514';
  end if;
  return new;
end $$;
create trigger booking_pages_timezone before insert or update of timezone on public.booking_pages
  for each row execute function app.check_timezone();

create table public.meeting_types (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  page_id uuid not null,
  name text not null check (length(trim(name)) between 2 and 120),
  description text check (description is null or length(description) <= 1000),
  duration_min integer not null default 30 check (duration_min between 10 and 480),
  buffer_before_min integer not null default 0 check (buffer_before_min between 0 and 120),
  buffer_after_min integer not null default 10 check (buffer_after_min between 0 and 120),
  min_notice_hours integer not null default 12 check (min_notice_hours between 0 and 720),
  max_days_ahead integer not null default 30 check (max_days_ahead between 1 and 180),
  max_per_day integer check (max_per_day is null or max_per_day between 1 and 50),
  requires_approval boolean not null default true,
  location text not null default 'Video call; the link is sent when the meeting is confirmed' check (length(location) between 2 and 300),
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, page_id) references public.booking_pages (org_id, id) on delete cascade
);
create trigger meeting_types_touch before update on public.meeting_types for each row execute function app.touch_updated_at();

create table public.availability_rules (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  page_id uuid not null,
  weekday smallint not null check (weekday between 1 and 7), -- ISO: 1 = Monday
  start_time time not null,
  end_time time not null,
  check (end_time > start_time),
  foreign key (org_id, page_id) references public.booking_pages (org_id, id) on delete cascade
);

create table public.booking_blocks (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  page_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  note text check (note is null or length(note) <= 300),
  check (ends_at > starts_at),
  foreign key (org_id, page_id) references public.booking_pages (org_id, id) on delete cascade
);

create table public.bookings (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null,
  page_id uuid not null,
  meeting_type_id uuid references public.meeting_types (id) on delete set null,
  host_membership_id uuid not null,
  meeting_name text not null,
  guest_name text not null check (length(trim(guest_name)) between 2 and 120),
  guest_email text not null check (guest_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(guest_email) <= 254),
  guest_note text check (guest_note is null or length(guest_note) <= 2000),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  hold tstzrange not null,
  status text not null check (status in ('pending', 'confirmed', 'declined', 'cancelled')),
  manage_token_hash text not null,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  foreign key (org_id, page_id) references public.booking_pages (org_id, id) on delete cascade,
  constraint bookings_no_double_booking exclude using gist (host_membership_id with =, hold with &&)
    where (status in ('pending', 'confirmed'))
);
create index bookings_page_time on public.bookings (page_id, starts_at);

-- Who may see and manage a page: its owner, or anyone who can edit the business it belongs to.
-- Takes the page's columns, because a row being inserted isn't visible to a lookup in the same statement.
create or replace function app.can_manage_booking(p_org uuid, p_owner uuid, p_business uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and (p_owner = app.current_membership(p_org)
    or (p_business is not null and app.can_edit_business(p_org, p_business)))
$$;
create or replace function app.can_manage_booking_page(p_page uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.booking_pages p where p.id = p_page
    and app.can_manage_booking(p.org_id, p.owner_membership_id, p.business_id))
$$;
revoke all on function app.can_manage_booking(uuid, uuid, uuid), app.can_manage_booking_page(uuid), app.check_timezone() from public, anon;
grant execute on function app.can_manage_booking(uuid, uuid, uuid), app.can_manage_booking_page(uuid) to authenticated;

alter table public.booking_pages enable row level security;
alter table public.meeting_types enable row level security;
alter table public.availability_rules enable row level security;
alter table public.booking_blocks enable row level security;
alter table public.bookings enable row level security;

create policy booking_pages_read on public.booking_pages for select to authenticated using (app.can_manage_booking(org_id, owner_membership_id, business_id));
create policy booking_pages_insert on public.booking_pages for insert to authenticated
  with check (owner_membership_id = app.current_membership(org_id) and app.is_member(org_id)
    and (business_id is null or app.can_edit_business(org_id, business_id)));
create policy booking_pages_update on public.booking_pages for update to authenticated
  using (app.can_manage_booking(org_id, owner_membership_id, business_id)) with check (business_id is null or app.can_edit_business(org_id, business_id));
create policy booking_pages_delete on public.booking_pages for delete to authenticated using (app.can_manage_booking(org_id, owner_membership_id, business_id));

do $$
declare t text;
begin
  foreach t in array array['meeting_types', 'availability_rules', 'booking_blocks'] loop
    execute format('create policy %I on public.%I for all to authenticated using (app.can_manage_booking_page(page_id)) with check (app.can_manage_booking_page(page_id) and org_id = (select p.org_id from public.booking_pages p where p.id = page_id))', t || '_manage', t);
  end loop;
end $$;

create policy bookings_read on public.bookings for select to authenticated using (app.can_manage_booking_page(page_id));
create policy bookings_decide on public.bookings for update to authenticated
  using (app.can_manage_booking_page(page_id)) with check (app.can_manage_booking_page(page_id));

-- Hosts may only confirm or decline a request, or cancel a confirmed meeting.
create or replace function app.booking_transition() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if not ((old.status = 'pending' and new.status in ('confirmed', 'declined', 'cancelled'))
         or (old.status = 'confirmed' and new.status = 'cancelled')) then
      raise exception 'A % booking cannot become %', old.status, new.status using errcode = '23514';
    end if;
    new.decided_at := now();
    new.decided_by := auth.uid();
  end if;
  return new;
end $$;
revoke all on function app.booking_transition() from public, anon;
create trigger bookings_transition before update of status on public.bookings for each row execute function app.booking_transition();

revoke all on public.booking_pages, public.meeting_types, public.availability_rules, public.booking_blocks, public.bookings from anon, authenticated;
grant select, insert, delete on public.booking_pages to authenticated;
grant update (title, intro, timezone, active, business_id, slug) on public.booking_pages to authenticated;
grant select, insert, update, delete on public.meeting_types, public.availability_rules, public.booking_blocks to authenticated;
grant select on public.bookings to authenticated;
grant update (status) on public.bookings to authenticated;

-- Public functions ------------------------------------------------------------

create or replace function public.booking_page_public(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'title', p.title, 'intro', p.intro, 'timezone', p.timezone, 'slug', p.slug,
    'business', (select b.name from public.businesses b where b.id = p.business_id),
    'types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'description', t.description,
        'duration_min', t.duration_min, 'location', t.location, 'requires_approval', t.requires_approval) order by t.position, t.name)
      from public.meeting_types t where t.page_id = p.id and t.active), '[]'::jsonb))
  from public.booking_pages p
  join public.organisations o on o.id = p.org_id and o.status = 'active'
  where p.slug = lower(p_slug) and p.active
$$;

-- Open start times for a meeting type, from p_from for up to 14 days.
create or replace function public.booking_slots(p_type uuid, p_from date, p_days integer default 7)
returns table (starts_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
declare t public.meeting_types; p public.booking_pages; v_days integer := least(greatest(coalesce(p_days, 7), 1), 14);
begin
  select * into t from public.meeting_types where id = p_type and active;
  if t.id is null then return; end if;
  select * into p from public.booking_pages where id = t.page_id and active;
  if p.id is null then return; end if;

  return query
  with days as (
    select d::date as day from generate_series(greatest(p_from, (now() at time zone p.timezone)::date),
      least(p_from + v_days - 1, (now() at time zone p.timezone)::date + t.max_days_ahead), interval '1 day') d
  ), candidates as (
    select s.slot at time zone p.timezone as start_at
    from days d
    join public.availability_rules r on r.page_id = p.id and r.weekday = extract(isodow from d.day)
    cross join lateral generate_series(d.day + r.start_time, d.day + r.end_time - make_interval(mins => t.duration_min), interval '15 minutes') s(slot)
  )
  select c.start_at from candidates c
  where c.start_at >= now() + make_interval(hours => t.min_notice_hours)
    and not exists (select 1 from public.bookings b
      where b.host_membership_id = p.owner_membership_id and b.status in ('pending', 'confirmed')
        and b.hold && tstzrange(c.start_at - make_interval(mins => t.buffer_before_min),
                                c.start_at + make_interval(mins => t.duration_min + t.buffer_after_min)))
    and not exists (select 1 from public.booking_blocks k
      where k.page_id = p.id and tstzrange(k.starts_at, k.ends_at) && tstzrange(c.start_at, c.start_at + make_interval(mins => t.duration_min)))
    and (t.max_per_day is null or (select count(*) from public.bookings b
      where b.meeting_type_id = t.id and b.status in ('pending', 'confirmed')
        and (b.starts_at at time zone p.timezone)::date = (c.start_at at time zone p.timezone)::date) < t.max_per_day)
  order by 1;
end $$;

-- Books a slot. Returns the booking id, its status and a private token for the guest's manage link.
create or replace function public.book_meeting(p_type uuid, p_start timestamptz, p_name text, p_email text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare t public.meeting_types; p public.booking_pages; v_token text; v_id uuid; v_status text; v_email text := lower(trim(p_email));
begin
  select * into t from public.meeting_types where id = p_type and active;
  if t.id is null then raise exception 'That meeting type is not available.' using errcode = 'P0002'; end if;
  select * into p from public.booking_pages where id = t.page_id and active;
  if p.id is null then raise exception 'That booking page is not available.' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.booking_slots(p_type, (p_start at time zone p.timezone)::date, 1) s where s.starts_at = p_start) then
    raise exception 'That time is no longer available. Please choose another.' using errcode = 'P0001';
  end if;
  -- Simple abuse limits: three open requests per guest per page, sixty requests per page per day.
  if (select count(*) from public.bookings b where b.page_id = p.id and lower(b.guest_email) = v_email
      and b.status in ('pending', 'confirmed') and b.starts_at > now()) >= 3 then
    raise exception 'You already have three open requests on this page.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.bookings b where b.page_id = p.id and b.created_at > now() - interval '1 day') >= 60 then
    raise exception 'This page is not taking more requests today. Please try again tomorrow.' using errcode = 'P0001';
  end if;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_status := case when t.requires_approval then 'pending' else 'confirmed' end;
  begin
    insert into public.bookings (org_id, page_id, meeting_type_id, host_membership_id, meeting_name, guest_name, guest_email, guest_note,
      starts_at, ends_at, hold, status, manage_token_hash)
    values (p.org_id, p.id, t.id, p.owner_membership_id, t.name, trim(p_name), v_email, nullif(trim(coalesce(p_note, '')), ''),
      p_start, p_start + make_interval(mins => t.duration_min),
      tstzrange(p_start - make_interval(mins => t.buffer_before_min), p_start + make_interval(mins => t.duration_min + t.buffer_after_min)),
      v_status, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
    returning id into v_id;
  exception when exclusion_violation then
    raise exception 'That time was just taken. Please choose another.' using errcode = 'P0001';
  end;
  return jsonb_build_object('id', v_id, 'status', v_status, 'token', v_token);
end $$;

create or replace function public.booking_by_token(p_id uuid, p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'meeting', b.meeting_name, 'guest_name', b.guest_name, 'starts_at', b.starts_at, 'ends_at', b.ends_at,
    'status', b.status, 'timezone', p.timezone, 'page_title', p.title, 'slug', p.slug,
    'location', (select t.location from public.meeting_types t where t.id = b.meeting_type_id))
  from public.bookings b join public.booking_pages p on p.id = b.page_id
  where b.id = p_id and b.manage_token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

create or replace function public.cancel_booking_by_token(p_id uuid, p_token text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.bookings set status = 'cancelled', decided_at = now()
  where id = p_id and status in ('pending', 'confirmed') and starts_at > now()
    and manage_token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  return found;
end $$;

revoke all on function public.booking_page_public(text), public.booking_slots(uuid, date, integer),
  public.book_meeting(uuid, timestamptz, text, text, text), public.booking_by_token(uuid, text),
  public.cancel_booking_by_token(uuid, text) from public;
grant execute on function public.booking_page_public(text), public.booking_slots(uuid, date, integer),
  public.book_meeting(uuid, timestamptz, text, text, text), public.booking_by_token(uuid, text),
  public.cancel_booking_by_token(uuid, text) to anon, authenticated;
