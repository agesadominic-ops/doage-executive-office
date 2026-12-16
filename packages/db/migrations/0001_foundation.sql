-- DOAGE Executive Office: foundation schema
-- Tenancy, identity, roles and permissions, businesses, plans and audit.
-- Every tenant-owned table carries org_id; RLS is enabled on every table (see 0003).

create extension if not exists pgcrypto;

create schema if not exists app;
grant usage on schema app to authenticated, service_role;

-- Time-ordered UUIDs (version 7) so primary keys index well.
create or replace function app.uuid_v7() returns uuid
language sql volatile as $$
  select encode(
    set_bit(set_bit(
      overlay(uuid_send(gen_random_uuid())
        placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3)
        from 1 for 6),
      52, 1), 53, 1),
    'hex')::uuid
$$;

create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Plans and entitlements (prices are deliberately not stored here)
-- ---------------------------------------------------------------------------
create table public.plans (
  id uuid primary key default app.uuid_v7(),
  key text not null unique,
  name text not null,
  description text,
  is_internal boolean not null default false,
  status text not null default 'active' check (status in ('active', 'retired')),
  created_at timestamptz not null default now()
);

create table public.plan_entitlements (
  plan_id uuid not null references public.plans (id) on delete cascade,
  feature_key text not null,
  enabled boolean not null default true,
  limit_value bigint, -- null means unlimited
  primary key (plan_id, feature_key)
);

-- ---------------------------------------------------------------------------
-- Organisations (tenants) and people
-- ---------------------------------------------------------------------------
create table public.organisations (
  id uuid primary key default app.uuid_v7(),
  name text not null check (length(trim(name)) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  plan_id uuid references public.plans (id),
  data_region text not null default 'unconfirmed',
  branding jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{"require_mfa": true, "timezone": "Africa/Nairobi"}'::jsonb,
  status text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger organisations_touch before update on public.organisations
  for each row execute function app.touch_updated_at();

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  timezone text not null default 'Africa/Nairobi',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_touch before update on public.profiles
  for each row execute function app.touch_updated_at();

-- Create a profile whenever Supabase Auth creates a user.
create or replace function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();

-- ---------------------------------------------------------------------------
-- Permissions, roles, memberships, grants
-- ---------------------------------------------------------------------------
create table public.permissions (
  key text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  module text not null,
  description text not null,
  ai_assignable boolean not null default true
);

create table public.roles (
  id uuid primary key default app.uuid_v7(),
  org_id uuid references public.organisations (id) on delete cascade, -- null = system role
  key text not null check (key ~ '^[a-z_]+$'),
  name text not null,
  description text,
  requires_mfa boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index roles_org_key on public.roles (coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

create table public.role_permissions (
  role_id uuid not null references public.roles (id) on delete cascade,
  permission_key text not null references public.permissions (key) on delete cascade,
  primary key (role_id, permission_key)
);

create table public.memberships (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role_id uuid not null references public.roles (id),
  status text not null default 'active' check (status in ('active', 'suspended')),
  title text,
  invited_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, user_id),
  unique (org_id, id)
);
create index memberships_user on public.memberships (user_id, status);
create trigger memberships_touch before update on public.memberships
  for each row execute function app.touch_updated_at();

create table public.businesses (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 120),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  sector text,
  description text,
  focus_areas text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'paused', 'archived')),
  settings jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, slug),
  unique (org_id, id)
);
create trigger businesses_touch before update on public.businesses
  for each row execute function app.touch_updated_at();

create table public.business_members (
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  membership_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (business_id, membership_id),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade,
  foreign key (org_id, membership_id) references public.memberships (org_id, id) on delete cascade
);

-- Scoped grants: one mailbox, calendar or business, with optional expiry.
create table public.access_grants (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  grantee_membership_id uuid not null,
  resource_type text not null check (resource_type in ('business', 'mail_account', 'calendar')),
  resource_id uuid not null,
  permissions text[] not null check (cardinality(permissions) > 0),
  expires_at timestamptz,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  foreign key (org_id, grantee_membership_id) references public.memberships (org_id, id) on delete cascade
);
create index access_grants_lookup on public.access_grants (grantee_membership_id, resource_type, resource_id);

create table public.invitations (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role_id uuid not null references public.roles (id),
  business_ids uuid[] not null default '{}',
  grants jsonb not null default '[]'::jsonb,
  token_hash text not null unique,
  invited_by uuid not null references auth.users (id),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at timestamptz,
  delivery_status text not null default 'queued' check (delivery_status in ('queued', 'sent', 'failed')),
  delivery_error text,
  created_at timestamptz not null default now()
);
create index invitations_org on public.invitations (org_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Audit trail (append-only)
-- ---------------------------------------------------------------------------
create table public.audit_events (
  id uuid primary key default app.uuid_v7(),
  org_id uuid references public.organisations (id) on delete cascade,
  actor_type text not null check (actor_type in ('user', 'agent', 'system')),
  actor_id uuid,
  action text not null,
  target_type text,
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_events_org_time on public.audit_events (org_id, created_at desc);

create or replace function app.prevent_audit_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_events is append-only';
end $$;
create trigger audit_events_immutable before update or delete on public.audit_events
  for each row execute function app.prevent_audit_mutation();

-- Usage metering, used for limits now and billing in Phase 7.
create table public.usage_events (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  meter_key text not null,
  quantity bigint not null check (quantity >= 0),
  occurred_at timestamptz not null default now()
);
create index usage_events_org_meter on public.usage_events (org_id, meter_key, occurred_at desc);
