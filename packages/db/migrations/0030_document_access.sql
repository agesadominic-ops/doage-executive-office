-- Who opened which document (Dominic, 17 Dec): every view and download in the Knowledge Centre is logged with the
-- person, time, device IP, device type and approximate place (from the hosting network's IP lookup). Downloads of
-- PDFs and images carry a watermark with the person's email, the time and the IP; the log says when one was added.
-- The web app writes the log on the server as it serves the file. People who can edit the document, and people with
-- the audit permission, can read its log. The log outlives the document, so the title is copied in.

create table public.document_access_log (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  document_id uuid references public.documents (id) on delete set null,
  document_title text not null,
  business_id uuid,
  uploaded_by uuid,
  user_id uuid references auth.users (id) on delete set null,
  email text,
  action text not null check (action in ('view', 'download')),
  ip text check (ip is null or length(ip) <= 64),
  device text check (device is null or length(device) <= 120),
  user_agent text check (user_agent is null or length(user_agent) <= 400),
  city text check (city is null or length(city) <= 120),
  region text check (region is null or length(region) <= 120),
  country text check (country is null or length(country) <= 8),
  watermarked boolean not null default false,
  created_at timestamptz not null default now()
);
create index document_access_doc on public.document_access_log (document_id, created_at desc);
create index document_access_org on public.document_access_log (org_id, created_at desc);

alter table public.document_access_log enable row level security;
revoke all on public.document_access_log from anon, authenticated;
grant select on public.document_access_log to authenticated;
create policy document_access_read on public.document_access_log for select to authenticated using (
  app.can_edit_knowledge(org_id, business_id, uploaded_by) or app.has_permission(org_id, 'audit.read'));

-- Records an access by the signed-in person to a document they can see. Returns their email for the watermark.
create or replace function public.log_document_access(p_document uuid, p_action text, p_ip text, p_device text, p_user_agent text,
  p_city text, p_region text, p_country text, p_watermarked boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare d public.documents; v_email text;
begin
  select * into d from public.documents where id = p_document;
  if d.id is null or not app.can_see_knowledge(d.org_id, d.business_id, d.visibility, d.uploaded_by) then
    raise exception 'Not found' using errcode = '42501';
  end if;
  if p_action not in ('view', 'download') then raise exception 'Unknown action' using errcode = '22023'; end if;
  select email into v_email from auth.users where id = auth.uid();
  insert into public.document_access_log (org_id, document_id, document_title, business_id, uploaded_by, user_id, email, action,
    ip, device, user_agent, city, region, country, watermarked)
  values (d.org_id, d.id, d.title, d.business_id, d.uploaded_by, auth.uid(), v_email, p_action,
    left(p_ip, 64), left(p_device, 120), left(p_user_agent, 400), left(p_city, 120), left(p_region, 120), left(p_country, 8), coalesce(p_watermarked, false));
  return v_email;
end $$;
revoke all on function public.log_document_access(uuid, text, text, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.log_document_access(uuid, text, text, text, text, text, text, text, boolean) to authenticated;

-- Watermarked copies too large to send straight back are parked here, one per person and document, readable
-- only by that person. Each new download overwrites the last copy.
insert into storage.buckets (id, name, public, file_size_limit)
values ('document-copies', 'document-copies', false, 31457280)
on conflict (id) do nothing;
create policy document_copies_own_read on storage.objects for select to authenticated
  using (bucket_id = 'document-copies' and (storage.foldername(name))[1] = auth.uid()::text);
create policy document_copies_own_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'document-copies' and (storage.foldername(name))[1] = auth.uid()::text);
create policy document_copies_own_update on storage.objects for update to authenticated
  using (bucket_id = 'document-copies' and (storage.foldername(name))[1] = auth.uid()::text);
