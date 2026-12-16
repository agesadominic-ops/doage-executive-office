-- Claude's review of pending matters (brief section 4: summaries, developments, questions,
-- commitments, deadlines, next steps and suggested replies).
-- A scheduled Claude session reads new mail a few times a day and records what it finds here
-- through app.record_matter_insight(). It never sends mail and never resolves or closes a matter:
-- triage only decides whether a matter shows in "Needs me", and a person can override it.

alter table public.matters
  add column triage text check (triage in ('needs_reply', 'fyi', 'noise')),
  add column insight jsonb,
  add column suggested_reply text,
  add column reviewed_at timestamptz,
  add column triage_overridden boolean not null default false;
grant update (triage, triage_overridden) on public.matters to authenticated;

-- A person's own triage choice is never overwritten by a later review.
create or replace function app.matter_triage_override() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and new.triage is distinct from old.triage then new.triage_overridden := true; end if;
  return new;
end $$;
create trigger matters_triage_override before update of triage on public.matters
  for each row execute function app.matter_triage_override();

-- What still needs reviewing: matters with activity since their last review, plus recent inbound mail
-- that rules did not turn into a matter (so the review can catch what rules missed).
create or replace view app.matters_to_review as
  select m.id as matter_id, m.org_id, m.account_id, m.title, m.status, m.last_message_id, m.last_activity_at
  from public.matters m
  where m.status not in ('resolved', 'closed') and (m.reviewed_at is null or m.reviewed_at < m.last_activity_at);

create or replace view app.unmatched_recent_mail as
  select msg.id as message_id, msg.account_id, a.email_address as mailbox, msg.from_address, msg.from_name, msg.subject, msg.sent_at, msg.is_answered
  from public.mail_messages msg
  join public.mail_accounts a on a.id = msg.account_id
  where msg.sent_at > now() - interval '3 days'
    and msg.from_address is distinct from lower(a.email_address)
    and not exists (select 1 from public.matters m where m.account_id = msg.account_id and m.thread_key = app.mail_thread_key(msg.subject));

revoke all on app.matters_to_review, app.unmatched_recent_mail from public, anon, authenticated;

-- Records a review. p_insight keys (all optional):
--   triage: needs_reply | fyi | noise
--   summary: text            developments, open_questions, commitments, next_steps: arrays of text
--   due_date: YYYY-MM-DD     suggested_reply: text      title: text
create or replace function app.record_matter_insight(p_matter uuid, p_insight jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_m public.matters; v_triage text := p_insight ->> 'triage'; v_due date;
begin
  select * into v_m from public.matters where id = p_matter for update;
  if v_m.id is null then raise exception 'No such matter'; end if;
  if v_triage is not null and v_triage not in ('needs_reply', 'fyi', 'noise') then raise exception 'Unknown triage %', v_triage; end if;
  begin v_due := nullif(p_insight ->> 'due_date', '')::date; exception when others then v_due := null; end;

  update public.matters set
    triage = case when triage_overridden then triage else coalesce(v_triage, triage) end,
    summary = coalesce(left(p_insight ->> 'summary', 2000), summary),
    title = coalesce(nullif(left(trim(p_insight ->> 'title'), 300), ''), title),
    insight = jsonb_strip_nulls(jsonb_build_object(
      'developments', p_insight -> 'developments', 'open_questions', p_insight -> 'open_questions',
      'commitments', p_insight -> 'commitments', 'next_steps', p_insight -> 'next_steps')),
    suggested_reply = coalesce(left(p_insight ->> 'suggested_reply', 8000), suggested_reply),
    due_date = coalesce(due_date, v_due),
    detected_by = case when detected_by = 'rules' then 'ai' else detected_by end,
    reason = case when detected_by = 'rules' and v_triage is not null then
      case v_triage when 'needs_reply' then 'Claude: needs your reply' when 'fyi' then 'Claude: for information' else 'Claude: no reply needed' end
      else reason end,
    reviewed_at = now()
  where id = p_matter;

  insert into public.matter_events (org_id, matter_id, type, note)
  values (v_m.org_id, p_matter, 'note', 'Reviewed by Claude' || coalesce(': ' || case v_triage
    when 'needs_reply' then 'needs your reply' when 'fyi' then 'for information only' when 'noise' then 'no reply needed' end, ''));
end $$;

-- Opens a matter for an email the rules missed.
create or replace function app.open_matter_from_message(p_message uuid, p_insight jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare msg record; v_id uuid;
begin
  select m.*, a.business_id as account_business, a.owner_membership_id as account_owner into msg
  from public.mail_messages m join public.mail_accounts a on a.id = m.account_id where m.id = p_message;
  if msg.id is null then raise exception 'No such message'; end if;
  insert into public.matters (org_id, business_id, account_id, owner_membership_id, title, status, thread_key,
    counterpart_address, counterpart_name, reason, detected_by, last_message_id, last_activity_at)
  values (msg.org_id, msg.account_business, msg.account_id, msg.account_owner,
    coalesce(nullif(left(trim(p_insight ->> 'title'), 300), ''), nullif(trim(msg.subject), ''), '(no subject)'),
    case when msg.is_answered then 'awaiting_external_response' else 'awaiting_my_response' end,
    app.mail_thread_key(msg.subject), msg.from_address, msg.from_name, 'Opened by Claude', 'ai', msg.id, coalesce(msg.sent_at, msg.created_at))
  on conflict (account_id, thread_key) do update set last_message_id = excluded.last_message_id
  returning id into v_id;
  perform app.record_matter_insight(v_id, p_insight);
  return v_id;
end $$;

revoke all on function app.record_matter_insight(uuid, jsonb), app.open_matter_from_message(uuid, jsonb), app.matter_triage_override()
  from public, anon, authenticated;
