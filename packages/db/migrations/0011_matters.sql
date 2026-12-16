-- Pending Matters Register (brief section 4).
-- A matter is an outstanding issue, usually opened from an email thread. Reading an email never
-- resolves a matter: only a person moves it to Resolved or Closed.
-- Detection here is rule-based (free, no AI): an inbound email that asks something or sets a
-- deadline and has not been answered opens a matter. AI analysis, when enabled, adds summaries,
-- due dates and suggested replies on top (detected_by = 'ai').

-- Mailboxes belong to a business, so matters land in the right part of the portfolio.
alter table public.mail_accounts add column business_id uuid;
alter table public.mail_accounts add constraint mail_accounts_business_fk
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id);
grant select (business_id), update (business_id) on public.mail_accounts to authenticated;

-- \Answered tells us the executive replied from any mail client (Roundcube, phone, this app).
alter table public.mail_messages add column is_answered boolean not null default false;

create table public.matters (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  account_id uuid,
  owner_membership_id uuid,
  delegated_to_membership_id uuid,
  title text not null check (length(trim(title)) between 1 and 300),
  status text not null default 'new' check (status in
    ('new', 'awaiting_my_response', 'awaiting_external_response', 'in_progress', 'delegated', 'overdue', 'resolved', 'closed')),
  thread_key text,
  counterpart_address text,
  counterpart_name text,
  summary text,
  reason text,
  detected_by text not null default 'manual' check (detected_by in ('manual', 'rules', 'ai')),
  due_date date,
  last_message_id uuid references public.mail_messages (id) on delete set null,
  last_activity_at timestamptz not null default now(),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (account_id, thread_key),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id),
  foreign key (org_id, account_id) references public.mail_accounts (org_id, id) on delete cascade,
  foreign key (org_id, owner_membership_id) references public.memberships (org_id, id) on delete set null (owner_membership_id),
  foreign key (org_id, delegated_to_membership_id) references public.memberships (org_id, id) on delete set null (delegated_to_membership_id)
);
create index matters_open on public.matters (org_id, status, last_activity_at desc);
create trigger matters_touch before update on public.matters for each row execute function app.touch_updated_at();

create table public.matter_events (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  matter_id uuid not null,
  type text not null check (type in ('opened', 'status', 'activity', 'note', 'edited')),
  from_status text,
  to_status text,
  actor_id uuid references auth.users (id),
  note text,
  created_at timestamptz not null default now(),
  foreign key (org_id, matter_id) references public.matters (org_id, id) on delete cascade
);
create index matter_events_matter on public.matter_events (matter_id, created_at);

-- Who may see a matter: whoever may read its mailbox; for manual matters, its owner or the business's people.
create or replace function app.can_see_matter(p_org uuid, p_account uuid, p_business uuid, p_owner uuid, p_delegate uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when p_account is not null then app.can_read_mail(p_org, p_account)
    else app.is_member(p_org) and (
      p_owner = app.current_membership(p_org) or p_delegate = app.current_membership(p_org)
      or (p_business is not null and app.can_see_business(p_org, p_business)))
  end
$$;
revoke all on function app.can_see_matter(uuid, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function app.can_see_matter(uuid, uuid, uuid, uuid, uuid) to authenticated;

alter table public.matters enable row level security;
alter table public.matter_events enable row level security;
create policy matters_read on public.matters for select to authenticated
  using (app.can_see_matter(org_id, account_id, business_id, owner_membership_id, delegated_to_membership_id));
create policy matters_insert on public.matters for insert to authenticated
  with check (account_id is null and detected_by = 'manual' and app.is_member(org_id)
    and app.can_see_matter(org_id, null, business_id, owner_membership_id, delegated_to_membership_id));
create policy matters_update on public.matters for update to authenticated
  using (app.can_see_matter(org_id, account_id, business_id, owner_membership_id, delegated_to_membership_id))
  with check (app.can_see_matter(org_id, account_id, business_id, owner_membership_id, delegated_to_membership_id));
create policy matter_events_read on public.matter_events for select to authenticated
  using (exists (select 1 from public.matters m where m.id = matter_id
    and app.can_see_matter(m.org_id, m.account_id, m.business_id, m.owner_membership_id, m.delegated_to_membership_id)));
create policy matter_events_note on public.matter_events for insert to authenticated
  with check (type = 'note' and actor_id = auth.uid() and exists (select 1 from public.matters m where m.id = matter_id
    and m.org_id = matter_events.org_id
    and app.can_see_matter(m.org_id, m.account_id, m.business_id, m.owner_membership_id, m.delegated_to_membership_id)));

revoke all on public.matters, public.matter_events from anon, authenticated;
grant select on public.matters, public.matter_events to authenticated;
grant insert (org_id, business_id, owner_membership_id, title, status, summary, due_date, counterpart_name, counterpart_address)
  on public.matters to authenticated;
grant update (status, title, due_date, business_id, owner_membership_id, delegated_to_membership_id, summary)
  on public.matters to authenticated;
grant insert (org_id, matter_id, type, actor_id, note) on public.matter_events to authenticated;

-- Every status change and edit is recorded, whoever or whatever made it.
create or replace function app.matter_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.matter_events (org_id, matter_id, type, to_status, actor_id, note)
    values (new.org_id, new.id, 'opened', new.status, auth.uid(), new.reason);
  elsif new.status is distinct from old.status then
    insert into public.matter_events (org_id, matter_id, type, from_status, to_status, actor_id)
    values (new.org_id, new.id, 'status', old.status, new.status, auth.uid());
  elsif (new.title, new.due_date, new.business_id, new.owner_membership_id, new.delegated_to_membership_id)
        is distinct from (old.title, old.due_date, old.business_id, old.owner_membership_id, old.delegated_to_membership_id)
        and auth.uid() is not null then
    insert into public.matter_events (org_id, matter_id, type, actor_id) values (new.org_id, new.id, 'edited', auth.uid());
  end if;
  return new;
end $$;
create trigger matters_history after insert or update on public.matters for each row execute function app.matter_history();

create or replace function app.matter_status_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('resolved', 'closed') and old.status not in ('resolved', 'closed') then new.resolved_at := now(); end if;
  if new.status not in ('resolved', 'closed') then new.resolved_at := null; end if;
  if new.status = 'delegated' and new.delegated_to_membership_id is null then
    raise exception 'Choose who the matter is delegated to.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger matters_status_stamp before update of status on public.matters for each row execute function app.matter_status_stamp();

-- ---------------------------------------------------------------------------------------------
-- Rule-based detection
-- ---------------------------------------------------------------------------------------------

create or replace function app.mail_thread_key(p_subject text) returns text
language sql immutable set search_path = '' as $$
  select left(lower(trim(regexp_replace(coalesce(p_subject, ''), '^\s*((re|fw|fwd|aw|sv|tr)\s*(\[\d+\])?\s*:\s*)+', '', 'i'))), 300)
$$;

-- The new part of an email, without quoted earlier messages.
create or replace function app.mail_new_text(p_body text) returns text
language sql immutable set search_path = '' as $$
  select left(regexp_replace(coalesce(p_body, ''),
    '\n\s*(On [^\n]{0,250}wrote:|-{2,} ?Original Message|From: [^\n]+\n(Sent|Date): |_{10,}|>).*$', '', 'i'), 3000)
$$;

-- Why an inbound email needs a reply, or null if it does not look like it does.
create or replace function app.mail_reply_reason(p_from text, p_own text, p_subject text, p_body text)
returns text language plpgsql immutable set search_path = '' as $$
declare v_text text := app.mail_new_text(p_body);
begin
  if p_from is null or p_from = lower(p_own) then return null; end if;
  if p_from ~* '(^|[._-])(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounce[s]?|notifications?|notify|alerts?|newsletters?|marketing|news|updates|billing|receipts?|support-noreply)@' then
    return null;
  end if;
  if coalesce(p_subject, '') ~* '(newsletter|webinar|unsubscribe|% off|discount|promo|your order|order confirmation|receipt|verification code|security alert|password reset|sign[- ]in|login attempt|delivery status|undeliver|out of office|automatic reply|auto-?reply)' then
    return null;
  end if;
  if coalesce(p_body, '') ~* '(unsubscribe|manage (your )?(email )?preferences|view (this email )?in (your )?browser)' then return null; end if;
  if v_text ~* '\m(deadline|urgent|asap|as soon as possible|by (end of|close of|cob|eod|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|next week)|no later than)\M' then
    return 'Mentions a deadline or urgency';
  end if;
  if v_text ~* '\m(please|kindly) (confirm|advise|revert|review|approve|sign|send|share|provide|let|respond|reply|get back)' then
    return 'Asks you to act or respond';
  end if;
  if v_text ~* '\m(could you|can you|would you|will you|are you able|let (me|us) know|get back to|look(ing)? forward to (hearing|your)|await(ing)? your|your (feedback|response|reply|thoughts|confirmation|approval|input|comments))' then
    return 'Asks for your response';
  end if;
  if v_text ~ '\?' then return 'Asks a question'; end if;
  return null;
end $$;

-- Re-evaluate the matters for one mailbox from its synced mail. Safe to run any number of times.
-- It only moves matters between New, Awaiting My Response and Awaiting External Response, and reopens
-- Resolved matters when new mail asks for something. In Progress, Delegated and Closed are left to people.
create or replace function app.refresh_matters(p_account uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  a record; t record; v_matter record; v_desired text; v_changed integer := 0;
begin
  select id, org_id, business_id, owner_membership_id, email_address into a from public.mail_accounts where id = p_account;
  if a.id is null then return 0; end if;

  for t in
    with inbound as (
      select m.*, app.mail_thread_key(m.subject) as tkey,
        app.mail_reply_reason(m.from_address, a.email_address, m.subject, m.body_text) as reason
      from public.mail_messages m
      where m.account_id = p_account and m.from_address is distinct from lower(a.email_address)
    ), latest as (
      select distinct on (tkey) * from inbound where tkey <> '' order by tkey, sent_at desc nulls last, uid desc
    )
    select * from latest
  loop
    select * into v_matter from public.matters where account_id = p_account and thread_key = t.tkey;
    v_desired := case when t.reason is null then null when t.is_answered then 'awaiting_external_response' else 'awaiting_my_response' end;

    if v_matter.id is null then
      if v_desired = 'awaiting_my_response' then
        insert into public.matters (org_id, business_id, account_id, owner_membership_id, title, status, thread_key,
          counterpart_address, counterpart_name, summary, reason, detected_by, last_message_id, last_activity_at)
        values (a.org_id, a.business_id, p_account, a.owner_membership_id,
          coalesce(nullif(trim(regexp_replace(t.subject, '^\s*((re|fw|fwd)\s*:\s*)+', '', 'i')), ''), '(no subject)'),
          'awaiting_my_response', t.tkey, t.from_address, t.from_name,
          left(regexp_replace(app.mail_new_text(t.body_text), '\s+', ' ', 'g'), 400), t.reason, 'rules', t.id, coalesce(t.sent_at, t.created_at));
        v_changed := v_changed + 1;
      end if;
      continue;
    end if;

    -- Newer mail on a known matter: record the activity.
    if v_matter.last_message_id is distinct from t.id and coalesce(t.sent_at, t.created_at) >= v_matter.last_activity_at then
      update public.matters set last_message_id = t.id, last_activity_at = coalesce(t.sent_at, t.created_at),
        counterpart_address = t.from_address, counterpart_name = coalesce(t.from_name, counterpart_name),
        summary = case when detected_by = 'rules' then left(regexp_replace(app.mail_new_text(t.body_text), '\s+', ' ', 'g'), 400) else summary end
      where id = v_matter.id;
      insert into public.matter_events (org_id, matter_id, type, note)
      values (a.org_id, v_matter.id, 'activity', 'New email from ' || coalesce(t.from_name, t.from_address, 'someone'));
      if v_matter.status = 'resolved' and v_desired = 'awaiting_my_response' then
        update public.matters set status = 'awaiting_my_response' where id = v_matter.id;
        v_changed := v_changed + 1;
        continue;
      end if;
    end if;

    if v_desired is not null and v_matter.status in ('new', 'awaiting_my_response', 'awaiting_external_response')
       and v_matter.status <> v_desired then
      update public.matters set status = v_desired where id = v_matter.id;
      v_changed := v_changed + 1;
    end if;
  end loop;
  return v_changed;
end $$;

-- Matters past their due date become Overdue (and return to the waiting state if the date moves).
create or replace function app.mark_overdue_matters() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  update public.matters set status = 'overdue'
  where due_date < current_date and status in ('new', 'awaiting_my_response', 'awaiting_external_response', 'in_progress');
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Flags (read, answered) change after a message first syncs, so the sync refreshes them for recent mail.
create or replace function app.record_mail_flags(p_account uuid, p_flags jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  update public.mail_messages m
  set is_read = coalesce((f ->> 'seen')::boolean, m.is_read), is_answered = coalesce((f ->> 'answered')::boolean, m.is_answered)
  from jsonb_array_elements(p_flags) f
  where m.account_id = p_account and m.folder = 'INBOX' and m.uid = (f ->> 'uid')::bigint
    and (m.is_read, m.is_answered) is distinct from (coalesce((f ->> 'seen')::boolean, m.is_read), coalesce((f ->> 'answered')::boolean, m.is_answered));
  get diagnostics v_count = row_count;
  perform app.refresh_matters(p_account);
  return v_count;
end $$;

-- Store new messages (now with the answered flag) and refresh matters straight after.
create or replace function app.record_mail_messages(p_account uuid, p_uid_validity bigint, p_last_uid bigint, p_messages jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_count integer;
begin
  select org_id into v_org from public.mail_accounts where id = p_account;
  if v_org is null then return 0; end if;
  if exists (select 1 from public.mail_accounts where id = p_account and uid_validity is distinct from p_uid_validity and uid_validity is not null) then
    delete from public.mail_messages where account_id = p_account and folder = 'INBOX';
  end if;
  insert into public.mail_messages (org_id, account_id, folder, uid, message_id, in_reply_to, from_address, from_name,
    to_addresses, cc_addresses, subject, sent_at, snippet, body_text, has_attachments, is_read, is_answered)
  select v_org, p_account, 'INBOX', (m ->> 'uid')::bigint, m ->> 'message_id', m ->> 'in_reply_to',
    lower(m ->> 'from_address'), m ->> 'from_name',
    coalesce(array(select jsonb_array_elements_text(m -> 'to')), '{}'),
    coalesce(array(select jsonb_array_elements_text(m -> 'cc')), '{}'),
    left(m ->> 'subject', 1000), nullif(m ->> 'sent_at', '')::timestamptz, left(m ->> 'snippet', 400),
    left(m ->> 'body_text', 50000), coalesce((m ->> 'has_attachments')::boolean, false), coalesce((m ->> 'is_read')::boolean, false),
    coalesce((m ->> 'is_answered')::boolean, false)
  from jsonb_array_elements(p_messages) m
  on conflict (account_id, folder, uid) do nothing;
  get diagnostics v_count = row_count;
  update public.mail_accounts
  set uid_validity = p_uid_validity, last_uid = greatest(case when uid_validity is distinct from p_uid_validity then 0 else last_uid end, p_last_uid),
      last_synced_at = now(), last_error = null, status = case when status = 'error' then 'active' else status end
  where id = p_account;
  if v_count > 0 then perform app.refresh_matters(p_account); end if;
  return v_count;
end $$;

-- A person changing a mailbox's business moves its open matters with it.
create or replace function app.mail_account_business_moved() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.matters set business_id = new.business_id
  where account_id = new.id and business_id is not distinct from old.business_id;
  return new;
end $$;
create trigger mail_accounts_business_moved after update of business_id on public.mail_accounts
  for each row when (new.business_id is distinct from old.business_id) execute function app.mail_account_business_moved();

-- Choosing a business for a mailbox requires being able to see that business.
create or replace function app.check_mail_account_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.business_id is not null and auth.uid() is not null and not app.can_see_business(new.org_id, new.business_id) then
    raise exception 'You cannot assign a mailbox to that business.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger mail_accounts_check_business before update of business_id on public.mail_accounts
  for each row execute function app.check_mail_account_business();

revoke all on function app.refresh_matters(uuid), app.mark_overdue_matters(), app.record_mail_flags(uuid, jsonb),
  app.matter_history(), app.matter_status_stamp(), app.mail_account_business_moved(), app.check_mail_account_business()
  from public, anon, authenticated;
grant execute on function app.refresh_matters(uuid), app.record_mail_flags(uuid, jsonb), app.mark_overdue_matters() to doage_worker;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'matters-overdue';
    -- 03:00 UTC is 06:00 in Nairobi, before the working day starts.
    perform cron.schedule('matters-overdue', '0 3 * * *', 'select app.mark_overdue_matters()');
  end if;
end $$;
