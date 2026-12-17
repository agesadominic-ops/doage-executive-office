-- Usage limits per company, set by the platform administrator on the Administration page:
-- people (members plus open invitations), file storage, and AI reviews requested each month.
-- A missing limit means no limit. Limits stop new use only: nothing already there is removed.

alter table public.organisations add column limits jsonb not null default '{}'::jsonb
  check (jsonb_typeof(limits) = 'object');

create or replace function app.org_limit(p_org uuid, p_key text) returns bigint
language sql stable security definer set search_path = '' as $$
  select nullif(o.limits ->> p_key, '')::bigint from public.organisations o where o.id = p_org
$$;

create or replace function app.org_usage(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seats', (select count(*) from public.memberships m where m.org_id = p_org and m.status = 'active')
           + (select count(*) from public.invitations i where i.org_id = p_org and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()),
    'storage_mb', round(((select coalesce(sum(d.size_bytes), 0) from public.documents d where d.org_id = p_org)
           + (select coalesce(sum(f.size_bytes), 0) from public.decision_files f where f.org_id = p_org)) / 1048576.0, 1),
    'reviews_month', (select count(*) from public.decisions d where d.org_id = p_org and d.review_requested_at >= date_trunc('month', now()))
  )
$$;

create or replace function app.check_org_limit(p_org uuid, p_key text, p_adding numeric, p_label text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare v_limit bigint := app.org_limit(p_org, p_key); v_used numeric;
begin
  if v_limit is null then return; end if;
  v_used := (app.org_usage(p_org) ->> p_key)::numeric;
  if v_used + p_adding > v_limit then
    raise exception 'Your company has reached its limit of % %', v_limit, p_label using errcode = 'P0001', hint = 'upgrade_plan';
  end if;
end $$;

create or replace function app.limit_invitations() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.check_org_limit(new.org_id, 'seats', 1, 'people');
  return new;
end $$;
create trigger invitations_limit before insert on public.invitations for each row execute function app.limit_invitations();

create or replace function app.limit_members() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'active' then return new; end if;
  -- Accepting an invitation turns an open invitation into a member: the count does not grow.
  if exists (select 1 from public.invitations i
       where i.org_id = new.org_id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
         and lower(i.email) = (select lower(u.email) from auth.users u where u.id = new.user_id)) then
    return new;
  end if;
  perform app.check_org_limit(new.org_id, 'seats', 1, 'people');
  return new;
end $$;
create trigger memberships_limit before insert on public.memberships for each row execute function app.limit_members();

create or replace function app.limit_storage() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.check_org_limit(new.org_id, 'storage_mb', new.size_bytes / 1048576.0, 'MB of files');
  return new;
end $$;
create trigger documents_limit before insert on public.documents for each row execute function app.limit_storage();
create trigger decision_files_limit before insert on public.decision_files for each row execute function app.limit_storage();

create or replace function app.limit_reviews() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'in_review' and (tg_op = 'INSERT' or old.status is distinct from 'in_review') then
    perform app.check_org_limit(new.org_id, 'reviews_month', 1, 'AI reviews this month');
  end if;
  return new;
end $$;
create trigger decisions_limit before insert or update of status on public.decisions for each row execute function app.limit_reviews();

-- For the Administration page: every company's limits and use.
create or replace function public.admin_usage()
returns table (org_id uuid, limits jsonb, usage jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then raise exception 'Only an administrator can see this' using errcode = '42501'; end if;
  return query select o.id, o.limits, app.org_usage(o.id) from public.organisations o;
end $$;

create or replace function public.admin_set_limits(p_org uuid, p_seats integer, p_storage_mb integer, p_reviews_month integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then raise exception 'Only an administrator can set limits' using errcode = '42501'; end if;
  if coalesce(p_seats, 1) < 1 or coalesce(p_storage_mb, 1) < 1 or coalesce(p_reviews_month, 0) < 0 then
    raise exception 'Limits must be positive numbers' using errcode = '22023';
  end if;
  update public.organisations set limits = jsonb_strip_nulls(jsonb_build_object('seats', p_seats, 'storage_mb', p_storage_mb, 'reviews_month', p_reviews_month))
  where id = p_org;
  if not found then raise exception 'Unknown company' using errcode = '22023'; end if;
end $$;

-- For the company's own admins (Settings > Team and access).
create or replace function public.my_usage(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.has_permission(p_org, 'members.manage') then return null; end if;
  return jsonb_build_object('limits', (select o.limits from public.organisations o where o.id = p_org), 'usage', app.org_usage(p_org));
end $$;

revoke all on function app.org_limit(uuid, text), app.org_usage(uuid), app.check_org_limit(uuid, text, numeric, text) from public, anon, authenticated;
revoke all on function public.admin_usage(), public.admin_set_limits(uuid, integer, integer, integer), public.my_usage(uuid) from public, anon;
grant execute on function public.admin_usage(), public.admin_set_limits(uuid, integer, integer, integer), public.my_usage(uuid) to authenticated;
