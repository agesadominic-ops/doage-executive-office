-- Leave and expense requests. Anyone in the company can ask for time off or claim an expense (with a
-- receipt photo). People who manage the team approve or decline. Both sides are told in the app and by email.

create table public.staff_requests (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  membership_id uuid not null,
  kind text not null check (kind in ('leave', 'expense')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  -- Leave
  leave_type text check (leave_type in ('annual', 'sick', 'compassionate', 'unpaid', 'other')),
  starts_on date,
  ends_on date,
  days numeric(5, 1) check (days is null or days between 0.5 and 365),
  -- Expense
  amount numeric(14, 2) check (amount is null or amount > 0),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  spent_on date,
  category text check (category is null or length(category) <= 60),
  receipt_path text unique,
  receipt_mime text,
  receipt_size integer check (receipt_size is null or receipt_size between 1 and 10485760),
  note text check (note is null or length(note) <= 2000),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, membership_id) references public.memberships (org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete set null (business_id),
  check (kind <> 'leave' or (leave_type is not null and starts_on is not null and ends_on is not null and ends_on >= starts_on and days is not null)),
  check (kind <> 'expense' or (amount is not null and currency is not null and spent_on is not null))
);
create index staff_requests_org on public.staff_requests (org_id, status, created_at desc);
create index staff_requests_member on public.staff_requests (membership_id, created_at desc);
create trigger staff_requests_touch before update on public.staff_requests for each row execute function app.touch_updated_at();

alter table public.staff_requests enable row level security;
revoke all on public.staff_requests from anon, authenticated;
grant select on public.staff_requests to authenticated;
grant insert (org_id, business_id, membership_id, kind, leave_type, starts_on, ends_on, days, amount, currency, spent_on, category,
  receipt_path, receipt_mime, receipt_size, note) on public.staff_requests to authenticated;

create policy staff_requests_read on public.staff_requests for select to authenticated
  using (membership_id = app.current_membership(org_id) or app.has_permission(org_id, 'members.manage'));
create policy staff_requests_insert on public.staff_requests for insert to authenticated
  with check (membership_id = app.current_membership(org_id) and status = 'pending'
    and (business_id is null or app.can_see_business(org_id, business_id)));

-- Count expense receipts toward the company's file limit (0037).
create or replace function app.org_usage(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seats', (select count(*) from public.memberships m where m.org_id = p_org and m.status = 'active')
           + (select count(*) from public.invitations i where i.org_id = p_org and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()),
    'storage_mb', round(((select coalesce(sum(d.size_bytes), 0) from public.documents d where d.org_id = p_org)
           + (select coalesce(sum(f.size_bytes), 0) from public.decision_files f where f.org_id = p_org)
           + (select coalesce(sum(r.receipt_size), 0) from public.staff_requests r where r.org_id = p_org)) / 1048576.0, 1),
    'reviews_month', (select count(*) from public.decisions d where d.org_id = p_org and d.review_requested_at >= date_trunc('month', now()))
  )
$$;
create or replace function app.limit_storage_receipt() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.check_org_limit(new.org_id, 'storage_mb', new.receipt_size / 1048576.0, 'MB of files');
  return new;
end $$;
revoke all on function app.limit_storage_receipt() from public, anon, authenticated;
create trigger staff_requests_limit before insert on public.staff_requests for each row
  when (new.receipt_size is not null) execute function app.limit_storage_receipt();

-- Tell the approvers (in the app and by email).
create or replace function app.staff_request_created() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record; v_name text; v_what text;
begin
  select coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1)) into v_name
  from public.memberships m join public.profiles p on p.id = m.user_id where m.id = new.membership_id;
  v_what := case when new.kind = 'leave'
    then format('%s days of %s leave from %s', trim_scale(new.days)::text, new.leave_type, to_char(new.starts_on, 'FMDD Mon'))
    else format('an expense of %s %s', new.currency, trim(to_char(new.amount, 'FM999,999,999,990.00'))) end;
  for r in
    select m.id, m.user_id, p.email from public.memberships m join public.profiles p on p.id = m.user_id
    where m.org_id = new.org_id and m.status = 'active' and m.id <> new.membership_id
      and app.membership_has_permission(m.id, 'members.manage')
  loop
    perform app.notify(new.org_id, r.user_id, 'task', format('%s asks for %s', v_name, v_what), new.note, '/requests?view=approve');
    if r.email is not null then
      perform app.enqueue_email(new.org_id, 'request_submitted', r.email,
        jsonb_build_object('name', v_name, 'what', v_what, 'kind', new.kind, 'note', new.note, 'request_id', new.id), 'staff_request', new.id);
    end if;
  end loop;
  return new;
end $$;
create trigger staff_requests_created after insert on public.staff_requests for each row execute function app.staff_request_created();

-- Approve or decline (people who manage the team), or cancel your own pending request.
create or replace function public.decide_staff_request(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.staff_requests; v_user uuid; v_email text; v_name text; v_what text;
begin
  select * into v from public.staff_requests where id = p_id for update;
  if v.id is null then raise exception 'Request not found' using errcode = '22023'; end if;
  if v.status <> 'pending' then raise exception 'This request has already been decided' using errcode = '22023'; end if;
  if p_status = 'cancelled' then
    if v.membership_id is distinct from app.current_membership(v.org_id) then
      raise exception 'Only the person who asked can cancel it' using errcode = '42501';
    end if;
  elsif p_status in ('approved', 'declined') then
    if not app.has_permission(v.org_id, 'members.manage') then
      raise exception 'Only someone who manages the team can decide' using errcode = '42501';
    end if;
    if v.membership_id = app.current_membership(v.org_id) then
      raise exception 'Someone else must approve your own request' using errcode = '42501';
    end if;
  else
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  update public.staff_requests set status = p_status, decided_by = auth.uid(), decided_at = now(),
    decision_note = nullif(left(trim(coalesce(p_note, '')), 1000), '')
  where id = p_id;
  if p_status = 'cancelled' then return; end if;

  select m.user_id, p.email, coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1)) into v_user, v_email, v_name
  from public.memberships m join public.profiles p on p.id = m.user_id where m.id = v.membership_id;
  v_what := case when v.kind = 'leave'
    then format('Your %s leave from %s to %s', v.leave_type, to_char(v.starts_on, 'FMDD Mon'), to_char(v.ends_on, 'FMDD Mon'))
    else format('Your expense of %s %s', v.currency, trim(to_char(v.amount, 'FM999,999,999,990.00'))) end;
  perform app.notify(v.org_id, v_user, 'task', format('%s was %s', v_what, p_status), p_note, '/requests');
  if v_email is not null then
    perform app.enqueue_email(v.org_id, 'request_decided', v_email,
      jsonb_build_object('name', v_name, 'what', v_what, 'status', p_status, 'note', nullif(trim(coalesce(p_note, '')), '')), 'staff_request', v.id);
  end if;
end $$;
revoke all on function public.decide_staff_request(uuid, text, text) from public, anon;
grant execute on function public.decide_staff_request(uuid, text, text) to authenticated;
revoke all on function app.staff_request_created() from public, anon, authenticated;

-- Receipts: a private bucket. A file is written only to a path the person's own request names, and read
-- by them or by people who manage the team.
insert into storage.buckets (id, name, public, file_size_limit)
values ('receipts', 'receipts', false, 10485760)
on conflict (id) do nothing;
create policy receipts_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and exists (select 1 from public.staff_requests r where r.receipt_path = storage.objects.name));
create policy receipts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and exists (select 1 from public.staff_requests r
    where r.receipt_path = storage.objects.name and r.membership_id = app.current_membership(r.org_id)));
