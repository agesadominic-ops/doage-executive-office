-- People who were invited join the company that invited them, even if they signed up without opening the
-- link (or the sign-up email lost it). They see their open invitations instead of the "create a company"
-- form, and cannot create a company while an invitation for their address is open.

-- Joins the signed-in user to one invitation. Shared by the link (token) and the "join" button (id).
create or replace function app.join_invitation(p_invitation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.invitations;
  v_membership uuid;
  v_business uuid;
  v_grant jsonb;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select * into v_inv from public.invitations where id = p_invitation for update;
  if v_inv.id is null or v_inv.revoked_at is not null or v_inv.accepted_at is not null or v_inv.expires_at < now() then
    raise exception 'This invitation is invalid or expired. Ask for a new one.' using errcode = '22023';
  end if;
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> lower(v_inv.email) then
    raise exception 'This invitation was sent to a different email address.' using errcode = '42501';
  end if;

  insert into public.memberships (org_id, user_id, role_id, invited_by)
  values (v_inv.org_id, auth.uid(), v_inv.role_id, v_inv.invited_by)
  on conflict (org_id, user_id) do update set status = 'active'
  returning id into v_membership;

  foreach v_business in array v_inv.business_ids loop
    insert into public.business_members (org_id, business_id, membership_id)
    values (v_inv.org_id, v_business, v_membership) on conflict do nothing;
  end loop;
  for v_grant in select * from jsonb_array_elements(v_inv.grants) loop
    insert into public.access_grants (org_id, grantee_membership_id, resource_type, resource_id, permissions, expires_at, created_by)
    values (v_inv.org_id, v_membership, v_grant ->> 'resource_type', (v_grant ->> 'resource_id')::uuid,
      array(select jsonb_array_elements_text(v_grant -> 'permissions')),
      nullif(v_grant ->> 'expires_at', '')::timestamptz, v_inv.invited_by);
  end loop;

  update public.invitations set accepted_at = now() where id = v_inv.id;
  return v_inv.org_id;
end $$;
revoke all on function app.join_invitation(uuid) from public, anon, authenticated;

create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select id into v_id from public.invitations where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if v_id is null then raise exception 'This invitation is invalid or expired. Ask for a new one.' using errcode = '22023'; end if;
  return app.join_invitation(v_id);
end $$;

-- Open invitations for the signed-in user's own email address.
create or replace function public.my_invitations()
returns table (invitation_id uuid, org_id uuid, organisation text, businesses text[], role text, invited_by text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.org_id, o.name,
    coalesce(array(select b.name from public.businesses b where b.id = any (i.business_ids) order by b.name), '{}'),
    r.name, coalesce(nullif(p.full_name, ''), 'Your organisation'), i.expires_at
  from public.invitations i
  join public.organisations o on o.id = i.org_id and o.status = 'active'
  join public.roles r on r.id = i.role_id
  left join public.profiles p on p.id = i.invited_by
  where auth.uid() is not null
    and lower(i.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
    and not exists (select 1 from public.memberships m where m.org_id = i.org_id and m.user_id = auth.uid() and m.status = 'active')
  order by i.created_at desc
$$;

create or replace function public.accept_my_invitation(p_invitation uuid)
returns uuid language sql security definer set search_path = '' as $$
  select app.join_invitation(p_invitation)
$$;

-- A person with an open invitation joins it instead of creating a separate company.
create or replace function public.create_organisation(p_name text, p_slug text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_plan uuid;
  v_admin boolean := app.is_platform_admin();
  v_invited text;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not v_admin then
    select organisation into v_invited from public.my_invitations() limit 1;
    if v_invited is not null then
      raise exception 'You have been invited to %. Join it instead of creating a new company.', v_invited using errcode = '42501';
    end if;
  end if;
  select id into v_plan from public.plans where key = 'executive_starter';
  insert into public.organisations (name, slug, plan_id, status)
  values (trim(p_name), lower(p_slug), v_plan, case when v_admin then 'active' else 'pending' end) returning id into v_org;
  insert into public.memberships (org_id, user_id, role_id) values (v_org, auth.uid(), app.role_id('owner'));
  if not v_admin then
    perform app.notify_platform_admins('access', 'New sign-up waiting: ' || trim(p_name),
      'A new company signed up and is waiting for your approval.', '/admin');
  end if;
  return v_org;
end $$;

revoke all on function public.my_invitations() from public, anon;
revoke all on function public.accept_my_invitation(uuid) from public, anon;
grant execute on function public.my_invitations(), public.accept_my_invitation(uuid) to authenticated;
