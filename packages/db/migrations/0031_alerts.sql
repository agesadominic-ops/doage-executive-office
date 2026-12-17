-- Alerts (Dominic, 17 Dec: "can it also alert when someone sends something"). Each person gets an in-app alert
-- list (the bell) and, on devices where they switch it on, phone and desktop notifications (Web Push, free).
-- Alerts are raised for: mail that needs their reply (and, if they ask, every new email), tasks and issues given
-- to them, booking requests and cancellations, committee views ready on their decisions, AI director work finished
-- and meeting notes ready. The push-send Edge Function delivers them; it keeps its own VAPID keys in Vault.

create table public.notifications (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('matter', 'mail', 'task', 'issue', 'booking', 'decision', 'agent', 'meeting')),
  title text not null check (length(title) between 1 and 200),
  body text check (body is null or length(body) <= 500),
  url text not null default '/today' check (url ~ '^/[^/]'),
  read_at timestamptz,
  pushed_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user on public.notifications (user_id, created_at desc);
create index notifications_unpushed on public.notifications (created_at) where pushed_at is null;
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notifications_own_read on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_own_update on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create table public.push_subscriptions (
  id uuid primary key default app.uuid_v7(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) between 20 and 200),
  auth text not null check (length(auth) between 8 and 100),
  device text check (device is null or length(device) <= 120),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select (id, device, created_at, last_used_at) on public.push_subscriptions to authenticated;
create policy push_subscriptions_own on public.push_subscriptions for select to authenticated using (user_id = auth.uid());

create table public.notification_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  every_email boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.notification_settings enable row level security;
revoke all on public.notification_settings from anon, authenticated;
grant select on public.notification_settings to authenticated;
create policy notification_settings_own on public.notification_settings for select to authenticated using (user_id = auth.uid());

-- A device signs up for notifications. One device belongs to whoever signed up on it last.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_device text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if (select count(*) from public.push_subscriptions where user_id = auth.uid()) >= 10 then
    delete from public.push_subscriptions where id = (select id from public.push_subscriptions where user_id = auth.uid() order by coalesce(last_used_at, created_at) limit 1);
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_device, 120))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, created_at = now();
end $$;

create or replace function public.remove_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

create or replace function public.set_notification_settings(p_every_email boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.notification_settings (user_id, every_email) values (auth.uid(), coalesce(p_every_email, false))
  on conflict (user_id) do update set every_email = excluded.every_email, updated_at = now();
end $$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null) returns void
language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now()
  where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
$$;

-- The public half of the push keys, made by the push-send function on its first run.
create or replace function public.push_public_key() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'vapid_public_key'
$$;

revoke all on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text),
  public.set_notification_settings(boolean), public.mark_notifications_read(uuid[]), public.push_public_key() from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text),
  public.set_notification_settings(boolean), public.mark_notifications_read(uuid[]), public.push_public_key() to authenticated;

-- Wakes push-send (same shared secret as mail-sync).
create or replace function app.request_push_send() returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_token text;
begin
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then return; end if;
  select replace(decrypted_secret, '/mail-sync', '/push-send') into v_url from vault.decrypted_secrets where name = 'mail_sync_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'mail_sync_token';
  if v_url is null or v_token is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 60000)'
    using v_url, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'x-sync-token', v_token);
end $$;

create or replace function app.notifications_wake() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from new_rows n join public.push_subscriptions s on s.user_id = n.user_id) then
    perform app.request_push_send();
  end if;
  return null;
end $$;
create trigger notifications_wake after insert on public.notifications referencing new table as new_rows
  for each statement execute function app.notifications_wake();

-- Raises an alert for a person who is an active member of the organisation. Repeats within two minutes are dropped.
create or replace function app.notify(p_org uuid, p_user uuid, p_kind text, p_title text, p_body text, p_url text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or not exists (select 1 from public.memberships where org_id = p_org and user_id = p_user and status = 'active') then return; end if;
  if exists (select 1 from public.notifications where user_id = p_user and kind = p_kind and url = coalesce(p_url, '/today')
             and title = left(p_title, 200) and created_at > now() - interval '2 minutes') then return; end if;
  insert into public.notifications (org_id, user_id, kind, title, body, url)
  values (p_org, p_user, p_kind, left(p_title, 200), left(nullif(trim(coalesce(p_body, '')), ''), 500), coalesce(p_url, '/today'));
end $$;

create or replace function app.member_user(p_membership uuid) returns uuid
language sql stable security definer set search_path = '' as $$ select user_id from public.memberships where id = p_membership $$;

-- Mail that needs a reply.
create or replace function app.matter_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_target uuid; v_who text;
begin
  if tg_op = 'UPDATE' and new.delegated_to_membership_id is not distinct from old.delegated_to_membership_id then return null; end if;
  if new.status not in ('new', 'awaiting_my_response', 'delegated', 'overdue') then return null; end if;
  -- Old mail found when an account is first connected does not set off a burst of alerts.
  if new.last_activity_at < now() - interval '1 day' then return null; end if;
  v_target := coalesce(new.delegated_to_membership_id, new.owner_membership_id,
    (select a.owner_membership_id from public.mail_accounts a where a.id = new.account_id));
  v_who := coalesce(nullif(new.counterpart_name, ''), new.counterpart_address);
  perform app.notify(new.org_id, app.member_user(v_target), 'matter',
    case when tg_op = 'UPDATE' then 'Mail passed to you' else 'Needs your reply' end
      || coalesce(': ' || v_who, ''), new.title, '/matters/' || new.id);
  return null;
end $$;
create trigger matters_alert after insert or update of delegated_to_membership_id on public.matters
  for each row execute function app.matter_alert();

-- Every new email, for people who ask for it.
create or replace function app.mail_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  if new.folder <> 'INBOX' or coalesce(new.sent_at, now()) < now() - interval '2 hours' then return null; end if;
  select m.user_id into v_user from public.mail_accounts a join public.memberships m on m.id = a.owner_membership_id where a.id = new.account_id;
  if not exists (select 1 from public.notification_settings where user_id = v_user and every_email) then return null; end if;
  perform app.notify(new.org_id, v_user, 'mail', 'New email from ' || coalesce(nullif(new.from_name, ''), new.from_address, 'someone'),
    coalesce(new.subject, '(no subject)'), '/mail');
  return null;
end $$;
create trigger mail_messages_alert after insert on public.mail_messages for each row execute function app.mail_alert();

-- Tasks, issues and booking emails addressed to people who use the app also become alerts.
create or replace function app.outbound_email_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_user uuid; p jsonb := new.payload;
begin
  if new.kind not in ('task_assigned', 'task_update', 'issue_assigned', 'booking_request_host', 'booking_cancelled_host') then return null; end if;
  select m.user_id into v_user from public.memberships m join public.profiles pr on pr.id = m.user_id
  where m.org_id = new.org_id and m.status = 'active' and lower(pr.email) = lower(new.to_address) limit 1;
  if v_user is null then return null; end if;
  if new.kind = 'task_assigned' then
    perform app.notify(new.org_id, v_user, 'task', 'New task from ' || coalesce(p ->> 'sender_name', 'your team'), p ->> 'title', '/tasks/' || (p ->> 'task_id'));
  elsif new.kind = 'task_update' then
    perform app.notify(new.org_id, v_user, 'task', 'Task update: ' || coalesce(p ->> 'title', ''), coalesce(nullif(p ->> 'note', ''), 'Status: ' || coalesce(p ->> 'status', '')), '/tasks/' || (p ->> 'task_id'));
  elsif new.kind = 'issue_assigned' then
    perform app.notify(new.org_id, v_user, 'issue', 'Issue for you: ' || coalesce(p ->> 'title', ''), concat_ws(' · ', p ->> 'project', p ->> 'business'), '/projects');
  elsif new.kind = 'booking_request_host' then
    perform app.notify(new.org_id, v_user, 'booking', 'New booking: ' || coalesce(p ->> 'guest_name', 'a guest'), p ->> 'meeting', '/booking');
  else
    perform app.notify(new.org_id, v_user, 'booking', 'Booking cancelled: ' || coalesce(p ->> 'guest_name', 'a guest'), p ->> 'meeting', '/booking');
  end if;
  return null;
end $$;
create trigger outbound_emails_alert after insert on public.outbound_emails for each row execute function app.outbound_email_alert();

-- The Chief of Staff's view comes last, so the committee's views are complete.
create or replace function app.committee_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d record;
begin
  if new.seat <> 'chief_of_staff' then return null; end if;
  select id, org_id, title, raised_by into d from public.decisions where id = new.decision_id;
  perform app.notify(d.org_id, app.member_user(d.raised_by), 'decision', 'Committee views are ready', d.title, '/decisions/' || d.id);
  return null;
end $$;
create trigger committee_opinions_alert after insert on public.committee_opinions for each row execute function app.committee_alert();

create or replace function app.agent_task_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  if new.parent_task_id is not null or new.requested_by is null or new.status is not distinct from old.status
     or new.status not in ('done', 'needs_input') then return null; end if;
  select name into v_name from public.agents where org_id = new.org_id and key = new.agent_key;
  perform app.notify(new.org_id, new.requested_by, 'agent',
    coalesce(v_name, 'Your director') || case when new.status = 'done' then ' has finished' else ' needs more from you' end,
    new.title, '/agents/tasks/' || new.id);
  return null;
end $$;
create trigger agent_tasks_alert after update of status on public.agent_tasks for each row execute function app.agent_task_alert();

create or replace function app.meeting_notes_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'notes_ready' and old.status is distinct from 'notes_ready' then
    perform app.notify(new.org_id, new.created_by, 'meeting', 'Meeting notes are ready', new.title, '/meetings/' || new.id);
  end if;
  return null;
end $$;
create trigger meetings_alert after update of status on public.meetings for each row execute function app.meeting_notes_alert();

-- Used by push-send only.
create or replace function app.pushes_due(p_limit integer default 100) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  with due as (
    select n.id from public.notifications n
    where n.pushed_at is null and n.created_at > now() - interval '1 hour'
    order by n.created_at limit p_limit for update skip locked
  ), marked as (
    update public.notifications n set pushed_at = now() from due where n.id = due.id returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'body', m.body, 'url', m.url, 'kind', m.kind,
    'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
                      from public.push_subscriptions s where s.user_id = m.user_id))), '[]'::jsonb)
  into v from marked m;
  return v;
end $$;

create or replace function app.push_result(p_subscription uuid, p_gone boolean) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where id = p_subscription and p_gone;
  update public.push_subscriptions set last_used_at = now() where id = p_subscription and not p_gone;
$$;

revoke all on function app.request_push_send(), app.notify(uuid, uuid, text, text, text, text), app.member_user(uuid),
  app.pushes_due(integer), app.push_result(uuid, boolean) from public, anon, authenticated;
