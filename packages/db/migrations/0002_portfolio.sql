-- Business Portfolio Office and the live management agenda.
-- Every row belongs to one organisation and one business; the composite
-- foreign key (org_id, business_id) stops a row pointing at another tenant's business.

create table public.contacts (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  full_name text not null,
  emails text[] not null default '{}',
  phone text,
  company text,
  role_title text,
  tags text[] not null default '{}',
  notes text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);

create table public.projects (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  name text not null,
  description text,
  status text not null default 'planned' check (status in ('planned', 'active', 'at_risk', 'on_hold', 'completed', 'cancelled')),
  owner_name text,
  start_date date,
  due_date date,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);

create table public.deals (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  name text not null,
  counterparty text,
  stage text not null default 'lead' check (stage in ('lead', 'qualified', 'proposal', 'negotiation', 'won', 'lost')),
  value_amount numeric(18, 2) check (value_amount is null or value_amount >= 0),
  currency char(3) not null default 'KES',
  expected_close date,
  next_step text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);

create table public.partnerships (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  partner_name text not null,
  description text,
  stage text not null default 'exploring' check (stage in ('exploring', 'negotiating', 'pilot', 'active', 'paused', 'ended')),
  owner_name text,
  next_step text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);

create table public.kpis (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  name text not null,
  unit text,
  target_value numeric,
  direction text not null default 'up' check (direction in ('up', 'down')),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);

create table public.kpi_values (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  kpi_id uuid not null,
  period date not null,
  value numeric not null,
  source text not null default 'manual',
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (kpi_id, period),
  foreign key (org_id, kpi_id) references public.kpis (org_id, id) on delete cascade,
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);

create table public.risks (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  title text not null,
  description text,
  likelihood smallint not null default 3 check (likelihood between 1 and 5),
  impact smallint not null default 3 check (impact between 1 and 5),
  owner_name text,
  mitigation text,
  status text not null default 'open' check (status in ('open', 'mitigating', 'closed')),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);

-- Live management agenda. business_id is optional: personal items have none.
create table public.action_items (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  title text not null check (length(trim(title)) between 2 and 300),
  description text,
  owner_type text not null default 'human' check (owner_type in ('human', 'agent')),
  owner_membership_id uuid,
  owner_label text,
  due_date date,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'critical')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'blocked', 'done', 'cancelled')),
  source_type text not null default 'manual',
  source_id uuid,
  created_by uuid not null default auth.uid() references auth.users (id),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade,
  foreign key (org_id, owner_membership_id) references public.memberships (org_id, id) on delete set null (owner_membership_id)
);
create index action_items_open on public.action_items (org_id, status, due_date);

do $$
declare t text;
begin
  foreach t in array array['contacts', 'projects', 'deals', 'partnerships', 'risks', 'action_items'] loop
    execute format('create trigger %I before update on public.%I for each row execute function app.touch_updated_at()', t || '_touch', t);
  end loop;
  foreach t in array array['contacts', 'projects', 'deals', 'partnerships', 'kpis', 'kpi_values', 'risks'] loop
    execute format('create index %I on public.%I (org_id, business_id)', t || '_org_business', t);
  end loop;
end $$;
