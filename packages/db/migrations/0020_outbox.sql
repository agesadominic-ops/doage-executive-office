-- Outgoing system email: booking notices and invitations, sent from one of the organisation's own
-- mailboxes over SMTP by the mail-send Edge Function. Messages wait in an outbox, so nothing is lost
-- when the mail server is down: failed sends are retried with back-off, up to five attempts.

alter table public.mail_accounts add column sends_system_mail boolean not null default false;
create unique index mail_accounts_one_sender on public.mail_accounts (org_id) where sends_system_mail;
grant select (sends_system_mail) on public.mail_accounts to authenticated;

create table public.outbound_emails (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  kind text not null check (kind in ('invitation', 'booking_received', 'booking_confirmed', 'booking_declined',
    'booking_cancelled', 'booking_request_host', 'booking_cancelled_host')),
  to_address text not null check (to_address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  payload jsonb not null default '{}'::jsonb,
  related_type text,
  related_id uuid,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index outbound_emails_due on public.outbound_emails (next_attempt_at) where status = 'queued';
create index outbound_emails_org on public.outbound_emails (org_id, created_at desc);

alter table public.outbound_emails enable row level security;
create policy outbound_emails_read on public.outbound_emails for select to authenticated using (app.has_permission(org_id, 'org.admin'));
revoke all on public.outbound_emails from anon, authenticated;
-- The payload can hold a private link, so people see only the delivery record.
grant select (id, org_id, kind, to_address, related_type, related_id, status, attempts, last_error, sent_at, created_at)
  on public.outbound_emails to authenticated;

-- Choose (or clear) the mailbox that sends the organisation's system email. Only an organisation admin
-- who owns that mailbox can choose it, because mail goes out under that person's address.
create or replace function public.set_system_sender(p_org uuid, p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_permission(p_org, 'org.admin') then
    raise exception 'Only an organisation admin can choose the sending mailbox' using errcode = '42501';
  end if;
  if p_account is not null and not exists (select 1 from public.mail_accounts a where a.id = p_account and a.org_id = p_org
      and a.owner_membership_id = app.current_membership(p_org)) then
    raise exception 'Choose one of your own mailboxes' using errcode = '42501';
  end if;
  update public.mail_accounts set sends_system_mail = false where org_id = p_org and sends_system_mail and id is distinct from p_account;
  if p_account is not null then
    update public.mail_accounts set sends_system_mail = true where id = p_account;
  end if;
  perform app.audit(p_org, 'mail.system_sender_set', 'mail_account', p_account, '{}'::jsonb);
  update public.outbound_emails set next_attempt_at = now() where org_id = p_org and status = 'queued';
  perform app.request_mail_send();
end $$;
revoke all on function public.set_system_sender(uuid, uuid) from public, anon;
grant execute on function public.set_system_sender(uuid, uuid) to authenticated;

-- Wakes the mail-send function (same shared secret as mail-sync).
create or replace function app.request_mail_send() returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_token text;
begin
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then return; end if;
  select replace(decrypted_secret, '/mail-sync', '/mail-send') into v_url from vault.decrypted_secrets where name = 'mail_sync_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'mail_sync_token';
  if v_url is null or v_token is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 60000)'
    using v_url, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'x-sync-token', v_token);
end $$;

create or replace function app.enqueue_email(p_org uuid, p_kind text, p_to text, p_payload jsonb, p_related_type text, p_related uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.outbound_emails (org_id, kind, to_address, payload, related_type, related_id)
  values (p_org, p_kind, lower(trim(p_to)), coalesce(p_payload, '{}'::jsonb), p_related_type, p_related)
  returning id into v_id;
  perform app.request_mail_send();
  return v_id;
end $$;

-- For the mail-send function: claims due messages whose organisation has a sending mailbox.
create or replace function app.claim_outbound_emails(p_limit integer default 5)
returns table (id uuid, org_id uuid, kind text, to_address text, payload jsonb, attempts integer)
language plpgsql security definer set search_path = '' as $$
begin
  -- Messages stuck in "sending" (the function was stopped) go back to the queue after 10 minutes.
  update public.outbound_emails o set status = 'queued'
  where o.status = 'sending' and o.next_attempt_at < now() - interval '10 minutes';
  update public.outbound_emails o set last_error = 'No sending mailbox chosen yet. Choose one in Mail accounts.'
  where o.status = 'queued' and o.last_error is null
    and not exists (select 1 from public.mail_accounts a where a.org_id = o.org_id and a.sends_system_mail and a.status <> 'paused');
  return query
  update public.outbound_emails o set status = 'sending', attempts = o.attempts + 1, next_attempt_at = now()
  where o.id in (
    select q.id from public.outbound_emails q
    where q.status = 'queued' and q.next_attempt_at <= now()
      and exists (select 1 from public.mail_accounts a where a.org_id = q.org_id and a.sends_system_mail and a.status <> 'paused')
    order by q.next_attempt_at limit least(greatest(p_limit, 1), 20)
    for update skip locked)
  returning o.id, o.org_id, o.kind, o.to_address, o.payload, o.attempts;
end $$;

create or replace function app.sender_credentials(p_org uuid)
returns table (email_address text, display_name text, username text, password text, smtp_host text, smtp_port integer, smtp_tls boolean)
language sql stable security definer set search_path = '' as $$
  select a.email_address, o.name, a.username, s.decrypted_secret, a.smtp_host, a.smtp_port, a.smtp_tls
  from public.mail_accounts a
  join public.organisations o on o.id = a.org_id
  join vault.decrypted_secrets s on s.id = a.secret_id
  where a.org_id = p_org and a.sends_system_mail and a.status <> 'paused'
$$;

create or replace function app.record_email_result(p_id uuid, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.outbound_emails;
begin
  select * into e from public.outbound_emails where id = p_id;
  if e.id is null then return; end if;
  if p_ok then
    -- Private links are not kept once the message has gone.
    update public.outbound_emails set status = 'sent', sent_at = now(), last_error = null, payload = payload - 'token' where id = p_id;
  elsif e.attempts >= 5 then
    update public.outbound_emails set status = 'failed', last_error = left(p_error, 500), payload = payload - 'token' where id = p_id;
  else
    update public.outbound_emails set status = 'queued', last_error = left(p_error, 500),
      next_attempt_at = now() + make_interval(mins => (2 ^ e.attempts)::integer) where id = p_id;
  end if;
  if e.kind = 'invitation' and e.related_id is not null and (p_ok or e.attempts >= 5) then
    perform app.record_invitation_delivery(e.related_id, p_ok, p_error);
  end if;
end $$;

revoke all on function app.request_mail_send(), app.enqueue_email(uuid, text, text, jsonb, text, uuid),
  app.claim_outbound_emails(integer), app.sender_credentials(uuid), app.record_email_result(uuid, boolean, text)
  from public, anon, authenticated;

-- Retry what is due every five minutes.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'mail-send';
    perform cron.schedule('mail-send', '*/5 * * * *',
      $q$select app.request_mail_send() where exists (select 1 from public.outbound_emails where status = 'queued' and next_attempt_at <= now())$q$);
  end if;
end $$;

-- Booking notices ----------------------------------------------------------------

create or replace function app.booking_email_payload(b public.bookings) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('booking_id', b.id, 'meeting', b.meeting_name, 'guest_name', b.guest_name, 'guest_email', b.guest_email,
    'guest_note', b.guest_note, 'starts_at', b.starts_at, 'ends_at', b.ends_at, 'timezone', p.timezone, 'page_title', p.title,
    'host_name', coalesce(nullif(pr.full_name, ''), pr.email), 'host_email', pr.email,
    'location', (select t.location from public.meeting_types t where t.id = b.meeting_type_id))
  from public.booking_pages p
  join public.memberships m on m.id = b.host_membership_id
  join public.profiles pr on pr.id = m.user_id
  where p.id = b.page_id
$$;

-- New request: the guest gets a receipt (with their private manage link), the host a notice.
create or replace function app.booking_created_emails(p_booking uuid, p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.bookings; v jsonb;
begin
  select * into b from public.bookings where id = p_booking;
  v := app.booking_email_payload(b);
  perform app.enqueue_email(b.org_id, case when b.status = 'confirmed' then 'booking_confirmed' else 'booking_received' end,
    b.guest_email, v || jsonb_build_object('token', p_token), 'booking', b.id);
  if v ->> 'host_email' is not null then
    perform app.enqueue_email(b.org_id, 'booking_request_host', v ->> 'host_email', v || jsonb_build_object('status', b.status), 'booking', b.id);
  end if;
end $$;
revoke all on function app.booking_email_payload(public.bookings), app.booking_created_emails(uuid, text) from public, anon, authenticated;

do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.book_meeting(uuid, timestamptz, text, text, text)'::regprocedure);
  if position('booking_created_emails' in v_def) = 0 then
    v_def := replace(v_def, 'return jsonb_build_object(''id'', v_id, ''status'', v_status, ''token'', v_token);',
      'perform app.booking_created_emails(v_id, v_token);' || chr(10) || '  return jsonb_build_object(''id'', v_id, ''status'', v_status, ''token'', v_token);');
    if position('booking_created_emails' in v_def) = 0 then raise exception 'book_meeting was not updated'; end if;
    execute v_def;
  end if;
end $$;

-- Status changes: the host's decision goes to the guest; a guest's cancellation goes to the host.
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
  end if;
  return null;
end $$;
revoke all on function app.booking_status_emails() from public, anon, authenticated;
create trigger bookings_status_emails after update of status on public.bookings for each row execute function app.booking_status_emails();

-- Invitations go through the outbox instead of the separate worker.
create or replace function public.create_invitation(
  p_org uuid, p_email text, p_role_key text, p_business_ids uuid[] default '{}', p_grants jsonb default '[]'::jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_invitation uuid;
  v_role uuid := app.role_id(p_role_key);
  v_org_name text;
  v_inviter text;
  v_grant jsonb;
begin
  if not app.has_permission(p_org, 'members.manage') then
    raise exception 'not allowed to invite members' using errcode = '42501';
  end if;
  if v_role is null then raise exception 'unknown role %', p_role_key using errcode = '22023'; end if;
  if p_role_key = 'owner' and not app.has_permission(p_org, 'org.owner') then
    raise exception 'only an owner can invite an owner' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_business_ids) b(id) where app.business_org(b.id) is distinct from p_org) then
    raise exception 'business does not belong to this organisation' using errcode = '42501';
  end if;
  if jsonb_typeof(p_grants) <> 'array' then raise exception 'grants must be an array' using errcode = '22023'; end if;
  for v_grant in select * from jsonb_array_elements(p_grants) loop
    if (v_grant ->> 'resource_type') = 'business' and app.business_org((v_grant ->> 'resource_id')::uuid) is distinct from p_org then
      raise exception 'grant targets another organisation' using errcode = '42501';
    end if;
    if exists (select 1 from jsonb_array_elements_text(v_grant -> 'permissions') p(k) where not exists (select 1 from public.permissions where key = p.k)) then
      raise exception 'unknown permission in grant' using errcode = '22023';
    end if;
  end loop;

  insert into public.invitations (org_id, email, role_id, business_ids, grants, token_hash, invited_by)
  values (p_org, lower(trim(p_email)), v_role, p_business_ids, p_grants, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid())
  returning id into v_invitation;

  select name into v_org_name from public.organisations where id = p_org;
  select coalesce(nullif(full_name, ''), email) into v_inviter from public.profiles where id = auth.uid();

  -- The raw token is kept in the outbox only until the email has gone.
  perform app.enqueue_email(p_org, 'invitation', lower(trim(p_email)),
    jsonb_build_object('organisation_name', v_org_name, 'inviter_name', v_inviter, 'role_key', p_role_key, 'token', v_token),
    'invitation', v_invitation);
  return v_invitation;
end $$;
