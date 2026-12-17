-- Delegation (Dominic, 17 Dec): hand work to assistants and staff and follow it through. A task is an
-- agenda action with an owner. The person a task is delegated to always sees it, can move its status
-- and can post updates, even if their role gives them nothing else (assistants start with no access).
-- The person who delegated it is told by email when they choose to, and sees progress in one place.

-- The owner of an action can always see it, wherever it sits.
create or replace function app.can_see_action_item(p_org uuid, p_business uuid, p_created_by uuid, p_owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and (
    (p_owner is not null and p_owner = app.current_membership(p_org))
    or case when p_business is not null then app.can_see_business(p_org, p_business)
       else p_created_by = auth.uid() end
  )
$$;

-- Owners may update their own actions; the guard below keeps them to status changes.
create policy action_items_owner_update on public.action_items for update to authenticated
  using (owner_membership_id is not null and owner_membership_id = app.current_membership(org_id))
  with check (owner_membership_id is not null and owner_membership_id = app.current_membership(org_id));

create or replace function app.action_item_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  new.completed_at := case when new.status = 'done' then coalesce(old.completed_at, now()) else null end;
  -- Someone without agenda rights may only move the status of an action they own.
  if auth.uid() is not null and not app.has_permission(old.org_id, 'agenda.manage') then
    if (to_jsonb(new) - array['status', 'completed_at', 'updated_at']) <> (to_jsonb(old) - array['status', 'completed_at', 'updated_at']) then
      raise exception 'You can only change the status of a task given to you' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger action_items_guard before update on public.action_items
  for each row execute function app.action_item_guard();

-- A running log on each task: instructions, questions, progress.
create table public.action_item_updates (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  action_item_id uuid not null references public.action_items (id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 4000),
  author_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create index action_item_updates_item on public.action_item_updates (action_item_id, created_at);

create or replace function app.can_see_action_item_id(p_item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.action_items a where a.id = p_item
    and app.can_see_action_item(a.org_id, a.business_id, a.created_by, a.owner_membership_id));
$$;

alter table public.action_item_updates enable row level security;
create policy action_item_updates_read on public.action_item_updates for select to authenticated
  using (app.can_see_action_item_id(action_item_id));
create policy action_item_updates_insert on public.action_item_updates for insert to authenticated
  with check (author_id = auth.uid() and app.can_see_action_item_id(action_item_id)
    and org_id = (select a.org_id from public.action_items a where a.id = action_item_id));
revoke all on public.action_item_updates from anon, authenticated;
grant select, insert on public.action_item_updates to authenticated;

-- Emails about delegated work: to the owner when it is handed over, to the delegator when it is done.
alter table public.outbound_emails drop constraint outbound_emails_kind_check;
alter table public.outbound_emails add constraint outbound_emails_kind_check check (kind in ('invitation', 'booking_received',
  'booking_confirmed', 'booking_declined', 'booking_cancelled', 'booking_request_host', 'booking_cancelled_host', 'booking_calendar_host',
  'meeting_invite', 'meeting_invite_cancelled', 'meeting_invite_host', 'issue_assigned', 'task_assigned', 'task_update'));

-- p_to: 'owner' (the person doing the work) or 'delegator' (the person who handed it over).
create or replace function app.notify_task(p_item uuid, p_to text, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  a public.action_items;
  v_to text; v_name text; v_from text; v_business text;
begin
  select * into a from public.action_items where id = p_item;
  if a.id is null or not app.can_see_action_item(a.org_id, a.business_id, a.created_by, a.owner_membership_id) then
    raise exception 'task not found' using errcode = '42501';
  end if;
  if p_to = 'owner' then
    if not app.has_permission(a.org_id, 'agenda.manage') then raise exception 'not allowed to delegate' using errcode = '42501'; end if;
    select p.email, coalesce(nullif(p.full_name, ''), p.email) into v_to, v_name
    from public.memberships m join public.profiles p on p.id = m.user_id where m.id = a.owner_membership_id;
  elsif p_to = 'delegator' then
    select email, coalesce(nullif(full_name, ''), email) into v_to, v_name from public.profiles where id = a.created_by;
  else
    raise exception 'unknown recipient' using errcode = '22023';
  end if;
  if v_to is null then raise exception 'that person has no email address' using errcode = '22023'; end if;
  select coalesce(nullif(full_name, ''), email) into v_from from public.profiles where id = auth.uid();
  select name into v_business from public.businesses where id = a.business_id;
  return app.enqueue_email(a.org_id, case when p_to = 'owner' then 'task_assigned' else 'task_update' end, v_to, jsonb_build_object(
    'task_id', a.id, 'recipient_name', v_name, 'sender_name', v_from, 'title', a.title,
    'description', left(coalesce(a.description, ''), 2000), 'priority', a.priority, 'due_date', a.due_date,
    'status', a.status, 'business', v_business, 'note', left(coalesce(nullif(trim(p_note), ''), ''), 1000)),
    'action_item', a.id);
end $$;
revoke all on function app.notify_task(uuid, text, text) from public, anon;
grant execute on function app.notify_task(uuid, text, text) to authenticated;
