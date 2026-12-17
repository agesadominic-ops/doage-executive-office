-- Approvals, as the platform owner asked on 17 Dec:
-- - The super admin (the one person in platform_admins) can approve or decline any request in a company they
--   belong to, their own included: leave, expenses and feature access. Nobody else may decide their own.
-- - A leave or expense request still waiting after 1 day: the company's owners (and the super admin) are
--   alerted and emailed.
-- - Still waiting after 3 days: it is escalated, and from then on only an owner or the super admin can decide it.

-- The super admin, when they are an active member of the company.
create or replace function app.is_super_admin(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_platform_admin() and app.current_membership(p_org) is not null
$$;
revoke all on function app.is_super_admin(uuid) from public, anon;

alter table public.staff_requests add column reminded_at timestamptz;
alter table public.staff_requests add column escalated_at timestamptz;

create or replace function public.decide_staff_request(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.staff_requests; v_user uuid; v_email text; v_name text; v_what text; v_super boolean; v_owner boolean;
begin
  select * into v from public.staff_requests where id = p_id for update;
  if v.id is null then raise exception 'Request not found' using errcode = '22023'; end if;
  if v.status <> 'pending' then raise exception 'This request has already been decided' using errcode = '22023'; end if;
  v_super := app.is_super_admin(v.org_id);
  v_owner := v_super or app.has_permission(v.org_id, 'org.owner');
  if p_status = 'cancelled' then
    if v.membership_id is distinct from app.current_membership(v.org_id) then
      raise exception 'Only the person who asked can cancel it' using errcode = '42501';
    end if;
  elsif p_status in ('approved', 'declined') then
    if not v_super then
      if not app.has_permission(v.org_id, 'members.manage') then
        raise exception 'Only someone who manages the team can decide' using errcode = '42501';
      end if;
      if v.membership_id = app.current_membership(v.org_id) then
        raise exception 'Someone else must approve your own request' using errcode = '42501';
      end if;
      if v.escalated_at is not null and not v_owner then
        raise exception 'This request waited more than 3 days, so it has gone to the owner to decide' using errcode = '42501';
      end if;
    end if;
  else
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  update public.staff_requests set status = p_status, decided_by = auth.uid(), decided_at = now(),
    decision_note = nullif(left(trim(coalesce(p_note, '')), 1000), '')
  where id = p_id;
  if p_status = 'cancelled' then return; end if;
  -- Deciding your own request needs no message to yourself.
  if v.membership_id = app.current_membership(v.org_id) then return; end if;

  select m.user_id, p.email, coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1)) into v_user, v_email, v_name
  from public.memberships m join public.profiles p on p.id = m.user_id where m.id = v.membership_id;
  v_what := case when v.kind = 'leave'
    then format('Your %s leave from %s to %s', v.leave_type, to_char(v.starts_on, 'FMDD Mon'), to_char(v.ends_on, 'FMDD Mon'))
    else format('Your expense of %s %s', v.currency, trim(to_char(v.amount, 'FM999,999,999,990.00'))) end;
  perform app.notify(v.org_id, v_user, 'task', format('%s was %s', v_what, p_status), p_note, '/requests');
  if v_email is not null then
    perform app.enqueue_email(v.org_id, 'request_decided', v_email,
      jsonb_build_object('name', v_name, 'what', v_what, 'status', p_status, 'note', nullif(trim(coalesce(p_note, '')), '')), 'staff_request', v.id);
  end if;
end $$;
revoke all on function public.decide_staff_request(uuid, text, text) from public, anon;
grant execute on function public.decide_staff_request(uuid, text, text) to authenticated;

-- Runs every hour: the 1-day reminder and the 3-day escalation, each sent once per request.
create or replace function app.escalate_staff_requests() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; o record; v_name text; v_what text; v_stage text; v_n integer := 0;
begin
  for r in
    select s.* from public.staff_requests s join public.organisations g on g.id = s.org_id and g.status = 'active'
    where s.status = 'pending'
      and ((s.escalated_at is null and s.created_at < now() - interval '3 days')
        or (s.reminded_at is null and s.created_at < now() - interval '1 day'))
    for update of s skip locked
  loop
    v_stage := case when r.created_at < now() - interval '3 days' then 'escalated' else 'reminder' end;
    if v_stage = 'escalated' then
      update public.staff_requests set escalated_at = now(), reminded_at = coalesce(reminded_at, now()) where id = r.id;
    else
      update public.staff_requests set reminded_at = now() where id = r.id;
    end if;
    select coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1)) into v_name
    from public.memberships m join public.profiles p on p.id = m.user_id where m.id = r.membership_id;
    v_what := case when r.kind = 'leave'
      then format('%s days of %s leave from %s', trim_scale(r.days)::text, r.leave_type, to_char(r.starts_on, 'FMDD Mon'))
      else format('an expense of %s %s', r.currency, trim(to_char(r.amount, 'FM999,999,999,990.00'))) end;
    for o in
      select m.user_id, p.email from public.memberships m join public.profiles p on p.id = m.user_id
      where m.id <> r.membership_id and m.org_id = r.org_id and m.status = 'active'
        and (app.membership_has_permission(m.id, 'org.owner') or exists (select 1 from public.platform_admins a where a.user_id = m.user_id))
    loop
      perform app.notify(r.org_id, o.user_id, 'task',
        case when v_stage = 'escalated'
          then format('Escalated to you: %s asks for %s (waiting 3 days)', v_name, v_what)
          else format('Waiting over a day: %s asks for %s', v_name, v_what) end,
        r.note, '/requests?view=approve');
      if o.email is not null then
        perform app.enqueue_email(r.org_id, 'request_submitted', o.email,
          jsonb_build_object('name', v_name, 'what', v_what, 'kind', r.kind, 'note', r.note, 'request_id', r.id, 'stage', v_stage), 'staff_request', r.id);
      end if;
    end loop;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function app.escalate_staff_requests() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'request-escalation';
    perform cron.schedule('request-escalation', '20 * * * *', 'select app.escalate_staff_requests()');
  end if;
end $$;

-- Feature access requests: the super admin may also decide their own.
create or replace function public.decide_feature_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.feature_requests; v_user uuid;
begin
  select * into r from public.feature_requests where id = p_request for update;
  if r.id is null or not app.has_permission(r.org_id, 'members.manage') then
    raise exception 'Only someone who manages the team can decide' using errcode = '42501';
  end if;
  if r.status <> 'pending' then raise exception 'Already decided' using errcode = '22023'; end if;
  if r.membership_id = app.current_membership(r.org_id) and not app.is_super_admin(r.org_id) then
    raise exception 'You cannot approve your own request' using errcode = '42501';
  end if;
  update public.feature_requests set status = case when p_approve then 'approved' else 'declined' end, decided_by = auth.uid(), decided_at = now()
    where id = p_request;
  if p_approve then
    insert into public.member_features (membership_id, org_id, feature, granted_by) values (r.membership_id, r.org_id, r.feature, auth.uid())
      on conflict do nothing;
  end if;
  perform app.audit(r.org_id, case when p_approve then 'access.request_approved' else 'access.request_declined' end, 'membership', r.membership_id,
    jsonb_build_object('feature', r.feature));
  select user_id into v_user from public.memberships where id = r.membership_id;
  perform app.notify(r.org_id, v_user, 'access',
    case when p_approve then 'Access granted' else 'Access request declined' end,
    case r.feature when 'committee' then 'AI Executive Committee and Decision Room' when 'agents' then 'AI management team'
      when 'radar' then 'Opportunity Radar' else 'Business financials' end,
    case when p_approve then case r.feature when 'committee' then '/decisions' when 'agents' then '/agents' when 'radar' then '/radar' else '/portfolio' end
      else '/today' end);
end $$;
revoke all on function public.decide_feature_request(uuid, boolean) from public, anon;
grant execute on function public.decide_feature_request(uuid, boolean) to authenticated;
