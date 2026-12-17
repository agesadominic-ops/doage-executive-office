-- Project issues (Dominic, 17 Dec): track issues on a project and assign each one to anyone, either a
-- person in the organisation or an outside party (name, email, company), with priority, status, due
-- date and a running log of updates. Plus logos: an organisation logo and one per business, shown in
-- the app, on booking pages and in outgoing email.

create table public.project_issues (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  project_id uuid not null references public.projects (id) on delete cascade,
  title text not null check (length(trim(title)) between 2 and 200),
  description text check (description is null or length(description) <= 8000),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'blocked', 'resolved', 'closed')),
  assignee_membership_id uuid,
  assignee_name text check (assignee_name is null or length(assignee_name) <= 160),
  assignee_email text check (assignee_email is null or assignee_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  assignee_company text check (assignee_company is null or length(assignee_company) <= 160),
  due_date date,
  resolved_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade,
  foreign key (org_id, assignee_membership_id) references public.memberships (org_id, id) on delete set null (assignee_membership_id),
  -- One assignee: a team member, or an outside party, or nobody yet.
  check (assignee_membership_id is null or (assignee_name is null and assignee_email is null and assignee_company is null))
);
create index project_issues_project on public.project_issues (project_id, status);
create index project_issues_assignee on public.project_issues (assignee_membership_id) where assignee_membership_id is not null;
create index project_issues_due on public.project_issues (org_id, status, due_date);

-- The issue always belongs to its project's organisation and business, whatever the client sends.
create or replace function app.project_issue_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_business uuid;
begin
  select org_id, business_id into v_org, v_business from public.projects where id = new.project_id;
  if v_org is null then raise exception 'project not found' using errcode = '23503'; end if;
  new.org_id := v_org;
  new.business_id := v_business;
  new.assignee_email := nullif(lower(trim(new.assignee_email)), '');
  new.assignee_name := nullif(trim(new.assignee_name), '');
  new.assignee_company := nullif(trim(new.assignee_company), '');
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  if new.status in ('resolved', 'closed') then
    new.resolved_at := coalesce(case when tg_op = 'UPDATE' then old.resolved_at end, now());
  else
    new.resolved_at := null;
  end if;
  return new;
end $$;
create trigger project_issues_defaults before insert or update on public.project_issues
  for each row execute function app.project_issue_defaults();

create table public.project_issue_updates (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  issue_id uuid not null references public.project_issues (id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 4000),
  author_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create index project_issue_updates_issue on public.project_issue_updates (issue_id, created_at);

-- Who can work an issue: anyone who can edit the business, and the team member it is assigned to.
create or replace function app.can_work_issue(p_issue uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_issues i
    where i.id = p_issue
      and (app.can_edit_business(i.org_id, i.business_id)
        or (i.assignee_membership_id is not null and i.assignee_membership_id = app.current_membership(i.org_id)))
  );
$$;
create or replace function app.can_see_issue(p_issue uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_issues i
    where i.id = p_issue
      and (app.can_see_business(i.org_id, i.business_id)
        or (i.assignee_membership_id is not null and i.assignee_membership_id = app.current_membership(i.org_id)))
  );
$$;

alter table public.project_issues enable row level security;
alter table public.project_issue_updates enable row level security;

create policy project_issues_read on public.project_issues for select to authenticated
  using (app.can_see_business(org_id, business_id)
    or (assignee_membership_id is not null and assignee_membership_id = app.current_membership(org_id)));
create policy project_issues_insert on public.project_issues for insert to authenticated
  with check (app.can_edit_business(org_id, business_id));
create policy project_issues_update on public.project_issues for update to authenticated
  using (app.can_edit_business(org_id, business_id)
    or (assignee_membership_id is not null and assignee_membership_id = app.current_membership(org_id)))
  with check (app.can_edit_business(org_id, business_id)
    or (assignee_membership_id is not null and assignee_membership_id = app.current_membership(org_id)));
create policy project_issues_delete on public.project_issues for delete to authenticated
  using (app.can_edit_business(org_id, business_id));

create policy project_issue_updates_read on public.project_issue_updates for select to authenticated
  using (app.can_see_issue(issue_id));
create policy project_issue_updates_insert on public.project_issue_updates for insert to authenticated
  with check (author_id = auth.uid() and app.can_work_issue(issue_id)
    and org_id = (select i.org_id from public.project_issues i where i.id = issue_id));

revoke all on public.project_issues, public.project_issue_updates from anon, authenticated;
grant select, insert, delete on public.project_issues to authenticated;
-- An assignee may move the work along but cannot move the issue to another project.
grant update (title, description, priority, status, assignee_membership_id, assignee_name, assignee_email,
  assignee_company, due_date) on public.project_issues to authenticated;
grant select, insert on public.project_issue_updates to authenticated;

-- Email an outside assignee that an issue is theirs. Only when the person asks, from the issue page;
-- sent from the organisation's sending mailbox like every other system email.
alter table public.outbound_emails drop constraint outbound_emails_kind_check;
alter table public.outbound_emails add constraint outbound_emails_kind_check check (kind in ('invitation', 'booking_received',
  'booking_confirmed', 'booking_declined', 'booking_cancelled', 'booking_request_host', 'booking_cancelled_host', 'booking_calendar_host',
  'meeting_invite', 'meeting_invite_cancelled', 'meeting_invite_host', 'issue_assigned'));

create or replace function app.notify_issue_assignee(p_issue uuid, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  i public.project_issues;
  v_to text;
  v_name text;
  v_project text;
  v_business text;
  v_logo text;
  v_sender text;
begin
  select * into i from public.project_issues where id = p_issue;
  if i.id is null or not app.can_edit_business(i.org_id, i.business_id) then
    raise exception 'not allowed to notify for this issue' using errcode = '42501';
  end if;
  if i.assignee_membership_id is not null then
    select p.email, coalesce(nullif(p.full_name, ''), p.email) into v_to, v_name
    from public.memberships m join public.profiles p on p.id = m.user_id where m.id = i.assignee_membership_id;
  else
    v_to := i.assignee_email;
    v_name := i.assignee_name;
  end if;
  if v_to is null then raise exception 'this issue has no assignee email' using errcode = '22023'; end if;
  select pr.name, b.name, b.settings ->> 'logo_url' into v_project, v_business, v_logo
  from public.projects pr join public.businesses b on b.id = pr.business_id where pr.id = i.project_id;
  select coalesce(nullif(full_name, ''), email) into v_sender from public.profiles where id = auth.uid();
  return app.enqueue_email(i.org_id, 'issue_assigned', v_to, jsonb_build_object(
    'assignee_name', v_name, 'title', i.title, 'description', left(coalesce(i.description, ''), 2000),
    'priority', i.priority, 'due_date', i.due_date, 'project', v_project, 'business', v_business,
    'logo_url', v_logo, 'sender_name', v_sender, 'note', left(coalesce(nullif(trim(p_note), ''), ''), 1000)),
    'project_issue', i.id);
end $$;
revoke all on function app.notify_issue_assignee(uuid, text) from public, anon;
grant execute on function app.notify_issue_assignee(uuid, text) to authenticated;

-- Logos: a public bucket, because they appear in emails and on the public booking pages.
-- <org>/org/<file> is managed by organisation admins; <org>/business/<business>/<file> by whoever can edit that business.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brand-logos', 'brand-logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create or replace function app.can_manage_logo(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_uuid text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if v_parts[1] !~ v_uuid then return false; end if;
  if v_parts[2] = 'org' and array_length(v_parts, 1) = 3 then
    return app.has_permission(v_parts[1]::uuid, 'org.admin');
  end if;
  if v_parts[2] = 'business' and array_length(v_parts, 1) = 4 and v_parts[3] ~ v_uuid then
    return app.business_org(v_parts[3]::uuid) = v_parts[1]::uuid and app.can_edit_business(v_parts[1]::uuid, v_parts[3]::uuid);
  end if;
  return false;
end $$;

create policy brand_logos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'brand-logos' and app.can_manage_logo(name));
create policy brand_logos_update on storage.objects for update to authenticated
  using (bucket_id = 'brand-logos' and app.can_manage_logo(name))
  with check (bucket_id = 'brand-logos' and app.can_manage_logo(name));
create policy brand_logos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'brand-logos' and app.can_manage_logo(name));
create policy brand_logos_read on storage.objects for select to authenticated
  using (bucket_id = 'brand-logos' and app.can_manage_logo(name));

-- Public booking pages show the business logo, or the organisation logo when the page has no business.
create or replace function public.booking_page_public(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'title', p.title, 'intro', p.intro, 'timezone', p.timezone, 'slug', p.slug,
    'business', (select b.name from public.businesses b where b.id = p.business_id),
    'organisation', o.name,
    'logo_url', coalesce((select nullif(b.settings ->> 'logo_url', '') from public.businesses b where b.id = p.business_id), nullif(o.branding ->> 'logo_url', '')),
    'types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'description', t.description,
        'duration_min', t.duration_min, 'location', t.location, 'requires_approval', t.requires_approval) order by t.position, t.name)
      from public.meeting_types t where t.page_id = p.id and t.active), '[]'::jsonb))
  from public.booking_pages p
  join public.organisations o on o.id = p.org_id and o.status = 'active'
  where p.slug = lower(p_slug) and p.active
$$;
