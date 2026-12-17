-- Password reset links sent from the organisation's own mailbox.
-- Supabase's built-in mailer only reaches the project's own team, so reset emails go through the
-- outbox like every other system email. The one-time link is made by mail-send at sending time and
-- is never stored.

alter table public.outbound_emails drop constraint outbound_emails_kind_check;
alter table public.outbound_emails add constraint outbound_emails_kind_check check (kind in ('invitation', 'booking_received',
  'booking_confirmed', 'booking_declined', 'booking_cancelled', 'booking_request_host', 'booking_cancelled_host', 'booking_calendar_host',
  'meeting_invite', 'meeting_invite_cancelled', 'meeting_invite_host', 'issue_assigned', 'task_assigned', 'task_update', 'password_reset'));

-- Anyone may ask; the answer never says whether the address has an account.
-- At most three requests an hour per address.
create or replace function public.request_password_reset(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(trim(coalesce(p_email, ''))); v_user uuid; v_org uuid; v_name text;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return; end if;
  select u.id into v_user from auth.users u where lower(u.email) = v_email limit 1;
  if v_user is null then return; end if;
  if (select count(*) from public.outbound_emails where kind = 'password_reset' and to_address = v_email
      and created_at > now() - interval '1 hour') >= 3 then return; end if;
  -- Send from an organisation the person belongs to, preferring one with a sending mailbox.
  select m.org_id into v_org from public.memberships m
  where m.user_id = v_user and m.status = 'active'
  order by exists (select 1 from public.mail_accounts a where a.org_id = m.org_id and a.sends_system_mail and a.status <> 'paused') desc,
    m.created_at
  limit 1;
  if v_org is null then return; end if;
  select coalesce(nullif(p.full_name, ''), split_part(v_email, '@', 1)) into v_name from public.profiles p where p.id = v_user;
  perform app.enqueue_email(v_org, 'password_reset', v_email, jsonb_build_object('name', coalesce(v_name, split_part(v_email, '@', 1))),
    'user', v_user);
end $$;
revoke all on function public.request_password_reset(text) from public;
grant execute on function public.request_password_reset(text) to anon, authenticated;

-- Each business can send its own system email (tasks, issues, bookings, invitations) from its own mailbox,
-- so a task sent for Prova Help comes from the Prova Help address. Without one, the organisation's mailbox is used.
create table public.business_senders (
  business_id uuid primary key,
  org_id uuid not null references public.organisations (id) on delete cascade,
  account_id uuid not null references public.mail_accounts (id) on delete cascade,
  set_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);
alter table public.business_senders enable row level security;
create policy business_senders_read on public.business_senders for select to authenticated using (app.can_see_business(org_id, business_id));
revoke all on public.business_senders from anon, authenticated;
grant select on public.business_senders to authenticated;

-- Only an organisation admin can choose, and only one of their own mailboxes (mail goes out under that address).
create or replace function public.set_business_sender(p_business uuid, p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select org_id into v_org from public.businesses where id = p_business;
  if v_org is null or not app.has_permission(v_org, 'org.admin') then
    raise exception 'Only an organisation admin can choose the sending mailbox' using errcode = '42501';
  end if;
  if p_account is null then
    delete from public.business_senders where business_id = p_business;
  else
    if not exists (select 1 from public.mail_accounts a where a.id = p_account and a.org_id = v_org
        and a.owner_membership_id = app.current_membership(v_org)) then
      raise exception 'Choose one of your own mailboxes' using errcode = '42501';
    end if;
    insert into public.business_senders (business_id, org_id, account_id, set_by) values (p_business, v_org, p_account, auth.uid())
    on conflict (business_id) do update set account_id = excluded.account_id, set_by = excluded.set_by, created_at = now();
  end if;
  perform app.audit(v_org, 'mail.business_sender_set', 'business', p_business, jsonb_build_object('account_id', p_account));
  update public.outbound_emails set next_attempt_at = now() where org_id = v_org and status = 'queued';
  perform app.request_mail_send();
end $$;
revoke all on function public.set_business_sender(uuid, uuid) from public, anon;
grant execute on function public.set_business_sender(uuid, uuid) to authenticated;

-- Which business an email is for, worked out from what it is about.
alter table public.outbound_emails add column business_id uuid;
grant select (business_id) on public.outbound_emails to authenticated;

create or replace function app.outbound_email_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.business_id is null and new.related_id is not null then
    new.business_id := case new.related_type
      when 'action_item' then (select business_id from public.action_items where id = new.related_id)
      when 'project_issue' then (select business_id from public.project_issues where id = new.related_id)
      when 'booking' then (select p.business_id from public.bookings b join public.booking_pages p on p.id = b.page_id where b.id = new.related_id)
      when 'meeting_invite' then (select business_id from public.meeting_invites where id = new.related_id)
    end;
  end if;
  return new;
end $$;
create trigger outbound_emails_business before insert on public.outbound_emails
  for each row execute function app.outbound_email_business();

-- A mailbox that can send this email: the business's own, else the organisation's.
create or replace function app.email_sender_account(p_org uuid, p_business uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select a.id from public.business_senders s join public.mail_accounts a on a.id = s.account_id
      where p_business is not null and s.business_id = p_business and a.status <> 'paused'),
    (select a.id from public.mail_accounts a where a.org_id = p_org and a.sends_system_mail and a.status <> 'paused'))
$$;

drop function app.claim_outbound_emails(integer);
create function app.claim_outbound_emails(p_limit integer default 5)
returns table (id uuid, org_id uuid, business_id uuid, kind text, to_address text, payload jsonb, attempts integer)
language plpgsql security definer set search_path = '' as $$
begin
  -- Messages stuck in "sending" (the function was stopped) go back to the queue after 10 minutes.
  update public.outbound_emails o set status = 'queued'
  where o.status = 'sending' and o.next_attempt_at < now() - interval '10 minutes';
  update public.outbound_emails o set last_error = 'No sending mailbox chosen yet. Choose one in Mail accounts.'
  where o.status = 'queued' and o.last_error is null and app.email_sender_account(o.org_id, o.business_id) is null;
  return query
  update public.outbound_emails o set status = 'sending', attempts = o.attempts + 1, next_attempt_at = now()
  where o.id in (
    select q.id from public.outbound_emails q
    where q.status = 'queued' and q.next_attempt_at <= now()
      and app.email_sender_account(q.org_id, q.business_id) is not null
    order by q.next_attempt_at limit least(greatest(p_limit, 1), 20)
    for update skip locked)
  returning o.id, o.org_id, o.business_id, o.kind, o.to_address, o.payload, o.attempts;
end $$;

-- The sender for one email. The From name is the business's name when its own mailbox is used.
create or replace function app.sender_credentials(p_org uuid, p_business uuid)
returns table (email_address text, display_name text, username text, password text, smtp_host text, smtp_port integer, smtp_tls boolean)
language sql stable security definer set search_path = '' as $$
  select a.email_address,
    case when exists (select 1 from public.business_senders s where s.business_id = p_business and s.account_id = a.id)
      then (select b.name from public.businesses b where b.id = p_business) else o.name end,
    a.username, s.decrypted_secret, a.smtp_host, a.smtp_port, a.smtp_tls
  from public.mail_accounts a
  join public.organisations o on o.id = a.org_id
  join vault.decrypted_secrets s on s.id = a.secret_id
  where a.id = app.email_sender_account(p_org, p_business)
$$;
revoke all on function app.claim_outbound_emails(integer), app.sender_credentials(uuid, uuid), app.email_sender_account(uuid, uuid),
  app.outbound_email_business() from public, anon, authenticated;
