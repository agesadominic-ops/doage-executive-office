-- An invitation to particular businesses (for example Prova Help and Devicera) is sent in their name: from the
-- first business's own mailbox when it has one, with its logo, and the invite pages and Join buttons name them.

create or replace function public.create_invitation(
  p_org uuid, p_email text, p_role_key text, p_business_ids uuid[] default '{}', p_grants jsonb default '[]'::jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_invitation uuid;
  v_role uuid := app.role_id(p_role_key);
  v_org_name text;
  v_inviter text;
  v_grant jsonb;
  v_businesses text[];
  v_logo text;
begin
  if not app.has_permission(p_org, 'members.manage') then
    raise exception 'not allowed to invite members' using errcode = '42501';
  end if;
  if v_role is null then raise exception 'unknown role %', p_role_key using errcode = '22023'; end if;
  if p_role_key = 'owner' and not app.has_permission(p_org, 'org.owner') then
    raise exception 'only an owner can invite an owner' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_business_ids) b(id) where app.business_org(b.id) is distinct from p_org) then
    raise exception 'business does not belong to this organisation' using errcode = '42501';
  end if;
  if jsonb_typeof(p_grants) <> 'array' then raise exception 'grants must be an array' using errcode = '22023'; end if;
  for v_grant in select * from jsonb_array_elements(p_grants) loop
    if (v_grant ->> 'resource_type') = 'business' and app.business_org((v_grant ->> 'resource_id')::uuid) is distinct from p_org then
      raise exception 'grant targets another organisation' using errcode = '42501';
    end if;
    if exists (select 1 from jsonb_array_elements_text(v_grant -> 'permissions') p(k) where not exists (select 1 from public.permissions where key = p.k)) then
      raise exception 'unknown permission in grant' using errcode = '22023';
    end if;
  end loop;

  insert into public.invitations (org_id, email, role_id, business_ids, grants, token_hash, invited_by)
  values (p_org, lower(trim(p_email)), v_role, p_business_ids, p_grants, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid())
  returning id into v_invitation;

  select name into v_org_name from public.organisations where id = p_org;
  -- An invitation to particular businesses is sent in their name, from the first one's mailbox and with its logo.
  select coalesce(array_agg(b.name order by array_position(p_business_ids, b.id)), '{}') into v_businesses
  from public.businesses b where b.id = any (p_business_ids);
  if cardinality(p_business_ids) > 0 then
    select settings ->> 'logo_url' into v_logo from public.businesses where id = p_business_ids[1];
  end if;
  select coalesce(nullif(full_name, ''), email) into v_inviter from public.profiles where id = auth.uid();

  -- The raw token is kept in the outbox only until the email has gone.
  perform app.enqueue_email(p_org, 'invitation', lower(trim(p_email)),
    jsonb_build_object('organisation_name', v_org_name, 'inviter_name', v_inviter, 'role_key', p_role_key, 'token', v_token,
      'businesses', to_jsonb(v_businesses)) || case when v_logo is not null then jsonb_build_object('logo_url', v_logo) else '{}'::jsonb end,
    'invitation', v_invitation);
  return v_invitation;
end $$;

-- Invitation emails go out from the first invited business's mailbox (0032 picks the sender by business).
create or replace function app.outbound_email_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.business_id is null and new.related_id is not null then
    new.business_id := case new.related_type
      when 'action_item' then (select business_id from public.action_items where id = new.related_id)
      when 'project_issue' then (select business_id from public.project_issues where id = new.related_id)
      when 'booking' then (select p.business_id from public.bookings b join public.booking_pages p on p.id = b.page_id where b.id = new.related_id)
      when 'meeting_invite' then (select business_id from public.meeting_invites where id = new.related_id)
      when 'invitation' then (select i.business_ids[1] from public.invitations i where i.id = new.related_id)
    end;
  end if;
  return new;
end $$;

-- What an invitation link is for, so the page can say "Join Prova Help and Devicera" before signing in.
create or replace function public.invitation_preview(p_token text)
returns table (organisation text, businesses text[], invited_by text)
language sql stable security definer set search_path = '' as $$
  select o.name,
    coalesce(array(select b.name from public.businesses b where b.id = any (i.business_ids) order by array_position(i.business_ids, b.id)), '{}'),
    coalesce(nullif(p.full_name, ''), o.name)
  from public.invitations i
  join public.organisations o on o.id = i.org_id and o.status = 'active'
  left join public.profiles p on p.id = i.invited_by
  where p_token ~ '^[0-9a-f]{64}$'
    and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
$$;
revoke all on function public.invitation_preview(text) from public;
grant execute on function public.invitation_preview(text) to anon, authenticated;
