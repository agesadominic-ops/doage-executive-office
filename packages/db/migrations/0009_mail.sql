-- Mail accounts (cPanel IMAP/SMTP first) and synced messages.
-- Mailbox passwords live only in Supabase Vault, encrypted at rest. The app never reads them back;
-- only the worker role can fetch one, through app.mail_account_credentials().

create table public.mail_accounts (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  owner_membership_id uuid not null,
  label text,
  email_address text not null check (email_address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  provider text not null default 'imap' check (provider in ('imap')),
  username text not null,
  imap_host text not null check (imap_host ~ '^[A-Za-z0-9.-]+$'),
  imap_port integer not null default 993 check (imap_port between 1 and 65535),
  imap_tls boolean not null default true,
  smtp_host text not null check (smtp_host ~ '^[A-Za-z0-9.-]+$'),
  smtp_port integer not null default 465 check (smtp_port between 1 and 65535),
  smtp_tls boolean not null default true,
  secret_id uuid not null,
  status text not null default 'active' check (status in ('active', 'paused', 'error')),
  sync_days integer not null default 30 check (sync_days between 1 and 365),
  uid_validity bigint,
  last_uid bigint not null default 0,
  last_synced_at timestamptz,
  last_error text,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, email_address),
  foreign key (org_id, owner_membership_id) references public.memberships (org_id, id) on delete cascade
);
create trigger mail_accounts_touch before update on public.mail_accounts
  for each row execute function app.touch_updated_at();
create trigger mail_accounts_audit after insert or delete or update of label, status, owner_membership_id on public.mail_accounts
  for each row execute function app.audit_row_change();

create table public.mail_messages (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  account_id uuid not null,
  folder text not null default 'INBOX',
  uid bigint not null,
  message_id text,
  in_reply_to text,
  from_address text,
  from_name text,
  to_addresses text[] not null default '{}',
  cc_addresses text[] not null default '{}',
  subject text,
  sent_at timestamptz,
  snippet text,
  body_text text,
  has_attachments boolean not null default false,
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  unique (account_id, folder, uid),
  foreign key (org_id, account_id) references public.mail_accounts (org_id, id) on delete cascade
);
create index mail_messages_account_time on public.mail_messages (account_id, sent_at desc);
create index mail_messages_org_time on public.mail_messages (org_id, sent_at desc);

-- Who may read a mailbox: its owner (with mail.read), or someone granted mail.read on it.
create or replace function app.can_read_mail(p_org uuid, p_account uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.mail_accounts a
    where a.id = p_account and a.org_id = p_org
      and ((a.owner_membership_id = app.current_membership(p_org) and app.has_permission(p_org, 'mail.read'))
           or app.has_grant(p_org, 'mail_account', p_account, 'mail.read'))
  )
$$;

create or replace function app.owns_mail_account(p_org uuid, p_account uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.mail_accounts a
    where a.id = p_account and a.org_id = p_org and a.owner_membership_id = app.current_membership(p_org)
  )
$$;

alter table public.mail_accounts enable row level security;
alter table public.mail_messages enable row level security;
create policy mail_accounts_read on public.mail_accounts for select to authenticated using (app.can_read_mail(org_id, id));
create policy mail_accounts_update on public.mail_accounts for update to authenticated
  using (app.owns_mail_account(org_id, id)) with check (app.owns_mail_account(org_id, id));
create policy mail_accounts_delete on public.mail_accounts for delete to authenticated using (app.owns_mail_account(org_id, id));
create policy mail_messages_read on public.mail_messages for select to authenticated using (app.can_read_mail(org_id, account_id));
create policy mail_messages_mark_read on public.mail_messages for update to authenticated
  using (app.can_read_mail(org_id, account_id)) with check (app.can_read_mail(org_id, account_id));

revoke all on public.mail_accounts, public.mail_messages from anon, authenticated;
-- secret_id is not readable by users; they see everything else about their own mailboxes.
grant select (id, org_id, owner_membership_id, label, email_address, provider, username, imap_host, imap_port, imap_tls,
  smtp_host, smtp_port, smtp_tls, status, sync_days, last_synced_at, last_error, created_by, created_at, updated_at)
  on public.mail_accounts to authenticated;
grant update (label, status, sync_days) on public.mail_accounts to authenticated;
grant delete on public.mail_accounts to authenticated;
grant select on public.mail_messages to authenticated;
grant update (is_read) on public.mail_messages to authenticated;

-- Remove the stored password when a mailbox is removed.
create or replace function app.drop_mail_secret() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end $$;
create trigger mail_accounts_drop_secret after delete on public.mail_accounts
  for each row execute function app.drop_mail_secret();

create or replace function public.add_mail_account(
  p_org uuid, p_email text, p_username text, p_password text,
  p_imap_host text, p_imap_port integer, p_smtp_host text, p_smtp_port integer, p_label text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_membership uuid := app.current_membership(p_org);
  v_limit bigint;
  v_enabled boolean;
  v_id uuid := app.uuid_v7();
  v_secret uuid;
begin
  if v_membership is null or not app.has_permission(p_org, 'mail.read') then
    raise exception 'not allowed to connect a mailbox' using errcode = '42501';
  end if;
  if coalesce(length(p_password), 0) = 0 then raise exception 'password is required' using errcode = '22023'; end if;
  select e.enabled, e.limit_value into v_enabled, v_limit from public.entitlement(p_org, 'mail.accounts') e;
  if not coalesce(v_enabled, false) then
    raise exception 'your plan does not include mailboxes' using errcode = 'P0001', hint = 'upgrade_plan';
  end if;
  if v_limit is not null and (select count(*) from public.mail_accounts where org_id = p_org) >= v_limit then
    raise exception 'plan limit reached: % mailboxes', v_limit using errcode = 'P0001', hint = 'upgrade_plan';
  end if;

  v_secret := vault.create_secret(p_password, 'mail_account:' || v_id, 'Mailbox password for ' || lower(trim(p_email)));
  insert into public.mail_accounts (id, org_id, owner_membership_id, label, email_address, username,
    imap_host, imap_port, smtp_host, smtp_port, secret_id)
  values (v_id, p_org, v_membership, nullif(trim(p_label), ''), lower(trim(p_email)), trim(p_username),
    lower(trim(p_imap_host)), p_imap_port, lower(trim(p_smtp_host)), p_smtp_port, v_secret);

  perform graphile_worker.add_job('sync_mail_account', json_build_object('account_id', v_id),
    max_attempts := 3, job_key := 'mail-sync:' || v_id);
  return v_id;
end $$;

create or replace function public.update_mail_account_password(p_account uuid, p_password text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_acc public.mail_accounts;
begin
  select * into v_acc from public.mail_accounts where id = p_account;
  if v_acc.id is null or not app.owns_mail_account(v_acc.org_id, v_acc.id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if coalesce(length(p_password), 0) = 0 then raise exception 'password is required' using errcode = '22023'; end if;
  perform vault.update_secret(v_acc.secret_id, p_password);
  update public.mail_accounts set status = 'active', last_error = null where id = p_account;
  perform app.audit(v_acc.org_id, 'mail_accounts.password_changed', 'mail_accounts', p_account, '{}'::jsonb);
  perform graphile_worker.add_job('sync_mail_account', json_build_object('account_id', p_account),
    max_attempts := 3, job_key := 'mail-sync:' || p_account);
end $$;

revoke all on function public.add_mail_account(uuid, text, text, text, text, integer, text, integer, text) from public, anon;
revoke all on function public.update_mail_account_password(uuid, text) from public, anon;
grant execute on function public.add_mail_account(uuid, text, text, text, text, integer, text, integer, text) to authenticated;
grant execute on function public.update_mail_account_password(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Worker-only functions
-- ---------------------------------------------------------------------------
create or replace function app.mail_account_credentials(p_account uuid)
returns table (id uuid, org_id uuid, email_address text, username text, password text,
  imap_host text, imap_port integer, imap_tls boolean, sync_days integer, uid_validity bigint, last_uid bigint, status text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.org_id, a.email_address, a.username, s.decrypted_secret, a.imap_host, a.imap_port, a.imap_tls,
         a.sync_days, a.uid_validity, a.last_uid, a.status
  from public.mail_accounts a join vault.decrypted_secrets s on s.id = a.secret_id
  where a.id = p_account
$$;

create or replace function app.record_mail_messages(p_account uuid, p_uid_validity bigint, p_last_uid bigint, p_messages jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_count integer;
begin
  select org_id into v_org from public.mail_accounts where id = p_account;
  if v_org is null then return 0; end if;
  -- A new UIDVALIDITY means the server renumbered the folder: start again.
  if exists (select 1 from public.mail_accounts where id = p_account and uid_validity is distinct from p_uid_validity and uid_validity is not null) then
    delete from public.mail_messages where account_id = p_account and folder = 'INBOX';
  end if;
  insert into public.mail_messages (org_id, account_id, folder, uid, message_id, in_reply_to, from_address, from_name,
    to_addresses, cc_addresses, subject, sent_at, snippet, body_text, has_attachments, is_read)
  select v_org, p_account, 'INBOX', (m ->> 'uid')::bigint, m ->> 'message_id', m ->> 'in_reply_to',
    lower(m ->> 'from_address'), m ->> 'from_name',
    coalesce(array(select jsonb_array_elements_text(m -> 'to')), '{}'),
    coalesce(array(select jsonb_array_elements_text(m -> 'cc')), '{}'),
    left(m ->> 'subject', 1000), nullif(m ->> 'sent_at', '')::timestamptz, left(m ->> 'snippet', 400),
    left(m ->> 'body_text', 50000), coalesce((m ->> 'has_attachments')::boolean, false), coalesce((m ->> 'is_read')::boolean, false)
  from jsonb_array_elements(p_messages) m
  on conflict (account_id, folder, uid) do nothing;
  get diagnostics v_count = row_count;
  update public.mail_accounts
  set uid_validity = p_uid_validity, last_uid = greatest(case when uid_validity is distinct from p_uid_validity then 0 else last_uid end, p_last_uid),
      last_synced_at = now(), last_error = null, status = case when status = 'error' then 'active' else status end
  where id = p_account;
  return v_count;
end $$;

create or replace function app.record_mail_sync_error(p_account uuid, p_error text, p_auth_failed boolean default false)
returns void language sql security definer set search_path = '' as $$
  update public.mail_accounts
  set last_error = left(p_error, 500), status = case when p_auth_failed then 'error' else status end
  where id = p_account
$$;

-- Queues a sync for every active mailbox; job keys stop duplicates piling up.
create or replace function app.enqueue_mail_syncs() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_count integer := 0;
begin
  for v_id in select id from public.mail_accounts where status = 'active' loop
    perform graphile_worker.add_job('sync_mail_account', json_build_object('account_id', v_id),
      max_attempts := 3, job_key := 'mail-sync:' || v_id, job_key_mode := 'preserve_run_at');
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

revoke all on function app.can_read_mail(uuid, uuid), app.owns_mail_account(uuid, uuid) from public;
grant execute on function app.can_read_mail(uuid, uuid), app.owns_mail_account(uuid, uuid) to authenticated;
revoke all on function app.mail_account_credentials(uuid), app.record_mail_messages(uuid, bigint, bigint, jsonb),
  app.record_mail_sync_error(uuid, text, boolean), app.enqueue_mail_syncs(), app.drop_mail_secret() from public, authenticated;
grant execute on function app.mail_account_credentials(uuid), app.record_mail_messages(uuid, bigint, bigint, jsonb),
  app.record_mail_sync_error(uuid, text, boolean), app.enqueue_mail_syncs() to doage_worker;
