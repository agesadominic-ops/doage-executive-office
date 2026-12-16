-- Database role for the background worker. It has no RLS bypass and can only:
-- run graphile-worker's queue and call the narrow app.* functions jobs need.
-- In each environment, create a login role and grant it this one, for example:
--   create role doage_worker_login login password '<from your secret store>' in role doage_worker;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'doage_worker') then
    create role doage_worker nologin nobypassrls;
  end if;
end $$;

grant usage on schema app to doage_worker;
grant execute on function app.record_invitation_delivery(uuid, boolean, text) to doage_worker;
grant usage, create on schema graphile_worker to doage_worker;
grant all on all tables in schema graphile_worker to doage_worker;
grant all on all sequences in schema graphile_worker to doage_worker;
grant execute on all functions in schema graphile_worker to doage_worker;

-- graphile-worker enables RLS on its private tables with no policies, so only their owner
-- sees jobs. Let the worker role see and manage queue rows (they are not tenant data).
do $$
declare t text;
begin
  foreach t in array array['_private_jobs', '_private_job_queues', '_private_tasks', '_private_known_crontabs', '_private_workers'] loop
    if to_regclass('graphile_worker.' || t) is not null then
      execute format('create policy doage_worker_queue on graphile_worker.%I for all to doage_worker using (true) with check (true)', t);
    end if;
  end loop;
end $$;
