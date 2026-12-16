-- Business Portfolio Office: monthly financials per business (revenue, expenses, cash).
-- One row per business, month and currency. Follows the same access rules as the other portfolio records.

create table public.financials (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid not null,
  period date not null,
  currency char(3) not null default 'KES',
  revenue numeric(18, 2) check (revenue is null or revenue >= 0),
  expenses numeric(18, 2) check (expenses is null or expenses >= 0),
  cash_balance numeric(18, 2),
  notes text check (notes is null or length(notes) <= 5000),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade,
  unique (business_id, period, currency)
);
create index financials_org_business on public.financials (org_id, business_id, period desc);
create trigger financials_touch before update on public.financials for each row execute function app.touch_updated_at();

-- Any date in a month counts as that month.
create or replace function app.financials_month() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.period := date_trunc('month', new.period)::date;
  return new;
end $$;
revoke all on function app.financials_month() from public, anon;
create trigger financials_month before insert or update of period on public.financials for each row execute function app.financials_month();

alter table public.financials enable row level security;
create policy financials_read on public.financials for select to authenticated using (app.can_see_business(org_id, business_id));
create policy financials_insert on public.financials for insert to authenticated with check (app.can_edit_business(org_id, business_id));
create policy financials_update on public.financials for update to authenticated
  using (app.can_edit_business(org_id, business_id)) with check (app.can_edit_business(org_id, business_id));
create policy financials_delete on public.financials for delete to authenticated using (app.can_edit_business(org_id, business_id));

revoke all on public.financials from anon, authenticated;
grant select, insert, update, delete on public.financials to authenticated;
