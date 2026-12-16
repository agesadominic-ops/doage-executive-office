-- Free scheduled mail sync inside Supabase: pg_cron calls the mail-sync Edge Function
-- through pg_net, one request per active mailbox every 5 minutes, and once right after
-- a mailbox is added or its password changes. Where pg_cron or pg_net are not available
-- (local tests), requests are skipped and the graphile-worker path still works.

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
end $$;

-- Shared secret the Edge Function checks. Generated here and never shown to anyone.
-- The function URL is stored separately per environment as vault secret 'mail_sync_url'.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'mail_sync_token') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'mail_sync_token',
      'Shared secret for the mail-sync Edge Function');
  end if;
end $$;

create or replace function app.request_mail_sync(p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_token text;
begin
  if to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'mail_sync_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'mail_sync_token';
  if v_url is null or v_token is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 120000)'
    using v_url, jsonb_build_object('account_id', p_account),
          jsonb_build_object('Content-Type', 'application/json', 'x-sync-token', v_token);
end $$;
revoke all on function app.request_mail_sync(uuid) from public, anon, authenticated;

create or replace function app.request_all_mail_syncs() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_count integer := 0;
begin
  for v_id in select id from public.mail_accounts where status = 'active' loop
    perform app.request_mail_sync(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
revoke all on function app.request_all_mail_syncs() from public, anon, authenticated;

-- Sync straight away when a mailbox is added, resumed or given a new password.
create or replace function app.mail_account_sync_now() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active' or old.secret_id is distinct from new.secret_id
      or (old.last_error is not null and new.last_error is null and new.last_synced_at is not distinct from old.last_synced_at)) then
    perform app.request_mail_sync(new.id);
  end if;
  return new;
end $$;
create trigger mail_accounts_sync_now after insert or update of status, secret_id, last_error on public.mail_accounts
  for each row execute function app.mail_account_sync_now();

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'mail-sync';
    perform cron.schedule('mail-sync', '*/5 * * * *', 'select app.request_all_mail_syncs()');
  end if;
end $$;
