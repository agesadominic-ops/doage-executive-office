-- Monthly backups. On the 1st of each month (and when an owner asks) the backup-run Edge Function writes a
-- compressed copy of the company's data to the private "backups" bucket. Owners download them from
-- Settings > Data and backups. Monthly copies are kept for 12 months, ones made on request for 30 days.

create table public.data_backups (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  path text not null unique,
  size_bytes bigint not null check (size_bytes >= 0),
  tables integer not null default 0,
  rows_total integer not null default 0,
  kind text not null check (kind in ('monthly', 'manual')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index data_backups_org on public.data_backups (org_id, created_at desc);
alter table public.data_backups enable row level security;
revoke all on public.data_backups from anon, authenticated;
grant select on public.data_backups to authenticated;
-- A backup holds everything, private notes included, so only owners see them.
create policy data_backups_read on public.data_backups for select to authenticated
  using (app.has_permission(org_id, 'org.owner'));

insert into storage.buckets (id, name, public, file_size_limit)
values ('backups', 'backups', false, 52428800)
on conflict (id) do nothing;
create policy backups_read on storage.objects for select to authenticated
  using (bucket_id = 'backups' and exists (select 1 from public.data_backups b
    where b.path = storage.objects.name and app.has_permission(b.org_id, 'org.owner')));

-- For the backup-run function: which tables hold a company's data, and which columns to leave out
-- (sign-in tokens and secret references are never copied).
create or replace function app.backup_tables() returns table (table_name text, skip_columns text[])
language sql stable security definer set search_path = '' as $$
  select c.table_name::text,
    coalesce(array_agg(s.column_name::text) filter (where s.column_name is not null), '{}')
  from information_schema.columns c
  join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
  left join information_schema.columns s on s.table_schema = c.table_schema and s.table_name = c.table_name
    and s.column_name ~ '(token|secret|password|hash)'
  where c.table_schema = 'public' and c.column_name = 'org_id'
    and c.table_name not in ('outbound_emails', 'push_subscriptions', 'notifications', 'invitations', 'data_backups', 'usage_events')
  group by c.table_name
  order by c.table_name
$$;

create or replace function app.record_backup(p_org uuid, p_path text, p_size bigint, p_tables integer, p_rows integer, p_kind text, p_by uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.data_backups (org_id, path, size_bytes, tables, rows_total, kind, created_by)
  values (p_org, p_path, p_size, p_tables, p_rows, p_kind, p_by)
  on conflict (path) do update set size_bytes = excluded.size_bytes, tables = excluded.tables, rows_total = excluded.rows_total, created_at = now()
$$;

-- Backups past their keeping time; the function deletes the files, then the rows.
create or replace function app.expired_backups() returns table (id uuid, path text)
language sql stable security definer set search_path = '' as $$
  select b.id, b.path from public.data_backups b
  where (b.kind = 'monthly' and b.created_at < now() - interval '12 months')
     or (b.kind = 'manual' and b.created_at < now() - interval '30 days')
$$;
create or replace function app.forget_backup(p_id uuid) returns void
language sql security definer set search_path = '' as $$ delete from public.data_backups where id = p_id $$;

-- Wakes the backup-run function (same shared secret as mail-sync). No organisation means every active one.
create or replace function app.request_backup_run(p_org uuid, p_by uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_token text;
begin
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then return; end if;
  select replace(decrypted_secret, '/mail-sync', '/backup-run') into v_url from vault.decrypted_secrets where name = 'mail_sync_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'mail_sync_token';
  if v_url is null or v_token is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 300000)'
    using v_url, jsonb_strip_nulls(jsonb_build_object('org_id', p_org, 'by', p_by, 'kind', case when p_org is null then 'monthly' else 'manual' end)),
      jsonb_build_object('Content-Type', 'application/json', 'x-sync-token', v_token);
end $$;

-- An owner asks for a backup now (at most one an hour).
create or replace function public.request_backup(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.has_permission(p_org, 'org.owner') then
    raise exception 'Only an owner can make a backup' using errcode = '42501';
  end if;
  if exists (select 1 from public.data_backups b where b.org_id = p_org and b.kind = 'manual' and b.created_at > now() - interval '1 hour') then
    raise exception 'A backup was made in the last hour. Download that one, or try again later.' using errcode = '22023';
  end if;
  perform app.request_backup_run(p_org, auth.uid());
end $$;

revoke all on function app.backup_tables(), app.record_backup(uuid, text, bigint, integer, integer, text, uuid), app.expired_backups(),
  app.forget_backup(uuid), app.request_backup_run(uuid, uuid) from public, anon, authenticated;
revoke all on function public.request_backup(uuid) from public, anon;
grant execute on function public.request_backup(uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'monthly-backup';
    -- 02:30 UTC on the 1st (05:30 in Nairobi).
    perform cron.schedule('monthly-backup', '30 2 1 * *', 'select app.request_backup_run(null)');
  end if;
end $$;
