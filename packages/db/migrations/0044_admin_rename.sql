-- The administrator can rename any company from the administration page.
create or replace function public.admin_rename_organisation(p_org uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then raise exception 'Only an administrator can do this' using errcode = '42501'; end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 120 then
    raise exception 'Enter a name of 2 to 120 characters.' using errcode = '22023';
  end if;
  update public.organisations set name = trim(p_name) where id = p_org;
  if not found then raise exception 'That company was not found.' using errcode = '22023'; end if;
  perform app.audit(p_org, 'organisation.renamed', 'organisations', p_org, jsonb_build_object('name', trim(p_name)));
end $$;
revoke all on function public.admin_rename_organisation(uuid, text) from public, anon;
grant execute on function public.admin_rename_organisation(uuid, text) to authenticated;
