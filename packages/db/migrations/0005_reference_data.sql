-- Reference data: permission catalogue, system roles, plans and entitlements.
-- Plans carry no prices; pricing is configured later (Phase 7).

insert into public.permissions (key, module, description, ai_assignable) values
  ('org.owner',           'organisation', 'Owner rights, including assigning the owner role', false),
  ('org.admin',           'organisation', 'Change organisation settings, branding and integrations', false),
  ('org.billing',         'organisation', 'Manage plan and billing', false),
  ('members.manage',      'organisation', 'Invite people, change roles and grants', false),
  ('audit.read',          'organisation', 'Read the audit log', false),
  ('business.create',     'portfolio',    'Create businesses', false),
  ('business.delete',     'portfolio',    'Delete businesses', false),
  ('business.view_all',   'portfolio',    'See every business in the organisation', true),
  ('business.view',       'portfolio',    'See one business (grant)', true),
  ('business.edit',       'portfolio',    'Change records in businesses you can see', true),
  ('agenda.manage',       'agenda',       'Create and update action items', true),
  ('mail.read',           'mail',         'Read mail in permitted accounts', true),
  ('mail.draft',          'mail',         'Draft mail in permitted accounts', true),
  ('mail.send_approved',  'mail',         'Send mail that a human has approved', false),
  ('calendar.manage',     'calendar',     'Manage permitted calendars', true),
  ('booking.create',      'calendar',     'Create bookings', true),
  ('tasks.manage',        'agenda',       'Manage tasks', true),
  ('briefs.prepare',      'briefings',    'Prepare meeting briefs', true),
  ('decisions.approve',   'decisions',    'Approve, reject or defer decisions', false),
  ('agents.configure',    'agents',       'Configure AI agents and their permissions', false)
on conflict (key) do nothing;

insert into public.roles (org_id, key, name, description, requires_mfa) values
  (null, 'owner',     'Owner',     'Full control of the organisation', true),
  (null, 'admin',     'Admin',     'Users, roles, settings; no access to others'' mail unless granted', true),
  (null, 'executive', 'Executive', 'Runs their own office: mail, calendar, agenda, agents, decisions', true),
  (null, 'assistant', 'Assistant', 'Nothing by default; only what grants give', false),
  (null, 'member',    'Member',    'Works inside the businesses they are added to', false),
  (null, 'viewer',    'Viewer',    'Read-only inside the businesses they are added to', false)
on conflict do nothing;

insert into public.role_permissions (role_id, permission_key)
select r.id, p.key from public.roles r cross join public.permissions p
where r.org_id is null and r.key = 'owner'
on conflict do nothing;

insert into public.role_permissions (role_id, permission_key)
select r.id, k from public.roles r,
  unnest(array['org.admin', 'members.manage', 'audit.read', 'business.create', 'business.view_all', 'business.edit',
               'agenda.manage', 'agents.configure']) k
where r.org_id is null and r.key = 'admin'
on conflict do nothing;

insert into public.role_permissions (role_id, permission_key)
select r.id, k from public.roles r,
  unnest(array['business.create', 'business.view_all', 'business.edit', 'agenda.manage', 'mail.read', 'mail.draft',
               'mail.send_approved', 'calendar.manage', 'booking.create', 'tasks.manage', 'briefs.prepare',
               'decisions.approve', 'agents.configure']) k
where r.org_id is null and r.key = 'executive'
on conflict do nothing;

insert into public.role_permissions (role_id, permission_key)
select r.id, k from public.roles r, unnest(array['business.edit', 'agenda.manage', 'tasks.manage']) k
where r.org_id is null and r.key = 'member'
on conflict do nothing;

-- assistant and viewer intentionally have no role permissions.

insert into public.plans (key, name, description, is_internal) values
  ('executive_starter',      'Executive Starter',      'Personal AI assistant, calendar and bookings, basic email intelligence', false),
  ('executive_professional', 'Executive Professional', 'Multiple email accounts, pending matters, document intelligence', false),
  ('executive_business',     'Executive Business',     'Portfolio dashboards, AI management team, multiple users and assistants', false),
  ('enterprise',             'Enterprise',             'Multiple executives, organisation-wide agents, advanced permissions', false),
  ('internal_unlimited',     'Internal (DOAGE)',       'Unlimited plan for DOAGE Holdings', true)
on conflict (key) do nothing;

-- Limits are placeholders to be confirmed; null means unlimited.
insert into public.plan_entitlements (plan_id, feature_key, enabled, limit_value)
select p.id, e.feature_key, e.enabled, e.limit_value
from public.plans p
join (values
  ('executive_starter', 'seats', true, 1), ('executive_starter', 'businesses', true, 1),
  ('executive_starter', 'mail.accounts', true, 1), ('executive_starter', 'portfolio.multi_business', false, null),
  ('executive_starter', 'agents.team', false, null), ('executive_starter', 'assistants', false, null),
  ('executive_professional', 'seats', true, 2), ('executive_professional', 'businesses', true, 3),
  ('executive_professional', 'mail.accounts', true, 10), ('executive_professional', 'portfolio.multi_business', true, null),
  ('executive_professional', 'agents.team', false, null), ('executive_professional', 'assistants', true, 1),
  ('executive_business', 'seats', true, 10), ('executive_business', 'businesses', true, 10),
  ('executive_business', 'mail.accounts', true, 30), ('executive_business', 'portfolio.multi_business', true, null),
  ('executive_business', 'agents.team', true, null), ('executive_business', 'assistants', true, 5),
  ('enterprise', 'seats', true, null), ('enterprise', 'businesses', true, null),
  ('enterprise', 'mail.accounts', true, null), ('enterprise', 'portfolio.multi_business', true, null),
  ('enterprise', 'agents.team', true, null), ('enterprise', 'assistants', true, null),
  ('internal_unlimited', 'seats', true, null), ('internal_unlimited', 'businesses', true, null),
  ('internal_unlimited', 'mail.accounts', true, null), ('internal_unlimited', 'portfolio.multi_business', true, null),
  ('internal_unlimited', 'agents.team', true, null), ('internal_unlimited', 'assistants', true, null)
) as e (plan_key, feature_key, enabled, limit_value) on e.plan_key = p.key
on conflict do nothing;

-- Enforce the business limit of the organisation's plan.
create or replace function app.enforce_business_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_limit bigint; v_enabled boolean; v_count bigint;
begin
  select pe.enabled, pe.limit_value into v_enabled, v_limit
  from public.organisations o join public.plan_entitlements pe on pe.plan_id = o.plan_id and pe.feature_key = 'businesses'
  where o.id = new.org_id;
  if v_limit is not null then
    select count(*) into v_count from public.businesses where org_id = new.org_id and status <> 'archived';
    if v_count >= v_limit then
      raise exception 'plan limit reached: % businesses', v_limit using errcode = 'P0001', hint = 'upgrade_plan';
    end if;
  end if;
  return new;
end $$;
create trigger businesses_limit before insert on public.businesses
  for each row execute function app.enforce_business_limit();
