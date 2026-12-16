-- Remembers when Claude last reviewed mail, so each scheduled review reads only mail synced since.
create table app.review_state (
  id boolean primary key default true check (id),
  mail_reviewed_until timestamptz not null default now()
);
insert into app.review_state default values;
revoke all on app.review_state from public, anon, authenticated;

create or replace view app.unmatched_recent_mail as
  select msg.id as message_id, msg.account_id, a.email_address as mailbox, msg.from_address, msg.from_name, msg.subject, msg.sent_at, msg.is_answered
  from public.mail_messages msg
  join public.mail_accounts a on a.id = msg.account_id
  where msg.created_at > (select mail_reviewed_until from app.review_state)
    and msg.from_address is distinct from lower(a.email_address)
    and not exists (select 1 from public.matters m where m.account_id = msg.account_id and m.thread_key = app.mail_thread_key(msg.subject));
revoke all on app.unmatched_recent_mail from public, anon, authenticated;

create or replace function app.mark_mail_reviewed(p_until timestamptz) returns void
language sql security definer set search_path = '' as $$
  update app.review_state set mail_reviewed_until = greatest(mail_reviewed_until, p_until)
$$;
revoke all on function app.mark_mail_reviewed(timestamptz) from public, anon, authenticated;
