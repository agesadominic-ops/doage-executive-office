-- Pin search_path on the remaining functions (Supabase security advisor 0011).
alter function app.session_aal() set search_path = '';
alter function app.uuid_v7() set search_path = '';
alter function app.touch_updated_at() set search_path = '';
alter function app.prevent_audit_mutation() set search_path = '';
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'graphile_worker'::regnamespace loop
    execute format('alter function %s set search_path = ''''', f);
  end loop;
end $$;
