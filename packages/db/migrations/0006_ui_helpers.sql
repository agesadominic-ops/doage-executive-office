-- Read-only helpers the interface uses to decide which controls to show.
-- They answer for the calling user only; the RLS policies remain the enforcement point.

create or replace function public.can_edit_business_ui(p_business uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.can_edit_business(app.business_org(p_business), p_business)
$$;

revoke all on function public.can_edit_business_ui(uuid) from public, anon;
grant execute on function public.can_edit_business_ui(uuid) to authenticated;
