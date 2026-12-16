-- Knowledge Centre: uploaded documents and written knowledge items, searchable, with the same
-- business permissions as the rest of the office. Files live in a private Storage bucket
-- ("knowledge") under <org_id>/<document_id>/<file name>; reading one needs the document row.

create or replace function app.can_see_knowledge(p_org uuid, p_business uuid, p_visibility text, p_author uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and case
    when p_visibility = 'private' then p_author = auth.uid()
    when p_business is not null then app.can_see_business(p_org, p_business)
    else true
  end
$$;

-- Who may change or delete: the author, or anyone who can edit the business it belongs to.
create or replace function app.can_edit_knowledge(p_org uuid, p_business uuid, p_author uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_member(p_org) and (p_author = auth.uid() or (p_business is not null and app.can_edit_business(p_org, p_business)))
$$;
revoke all on function app.can_see_knowledge(uuid, uuid, text, uuid), app.can_edit_knowledge(uuid, uuid, uuid) from public, anon;
grant execute on function app.can_see_knowledge(uuid, uuid, text, uuid), app.can_edit_knowledge(uuid, uuid, uuid) to authenticated;

-- array_to_string is not marked immutable, so generated search columns use this wrapper.
create or replace function app.tags_text(p_tags text[]) returns text
language sql immutable parallel safe set search_path = '' as $$ select coalesce(array_to_string(p_tags, ' '), '') $$;

create table public.documents (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  title text not null check (length(trim(title)) between 1 and 300),
  description text check (description is null or length(description) <= 5000),
  file_name text not null check (length(file_name) between 1 and 200 and file_name !~ '[/\\]'),
  mime text not null check (length(mime) <= 120),
  size_bytes bigint not null check (size_bytes between 1 and 26214400),
  storage_path text not null unique,
  content_text text check (content_text is null or length(content_text) <= 200000),
  summary text check (summary is null or length(summary) <= 5000),
  extracted jsonb,
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  uploaded_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A')
    || setweight(to_tsvector('english', app.tags_text(tags)), 'A')
    || setweight(to_tsvector('english', coalesce(description, '') || ' ' || coalesce(summary, '')), 'B')
    || setweight(to_tsvector('english', left(coalesce(content_text, ''), 100000)), 'C')
  ) stored,
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade,
  check (storage_path = org_id::text || '/' || id::text || '/' || file_name)
);
create index documents_search on public.documents using gin (search);
create index documents_org on public.documents (org_id, business_id, created_at desc);
create trigger documents_touch before update on public.documents for each row execute function app.touch_updated_at();

create table public.knowledge_items (
  id uuid primary key default app.uuid_v7(),
  org_id uuid not null references public.organisations (id) on delete cascade,
  business_id uuid,
  title text not null check (length(trim(title)) between 2 and 300),
  body text not null check (length(body) between 1 and 20000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  visibility text not null default 'shared' check (visibility in ('shared', 'private')),
  author_type text not null default 'human' check (author_type in ('human', 'ai')),
  author_id uuid default auth.uid() references auth.users (id),
  source_refs jsonb not null default '[]',
  document_id uuid references public.documents (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A')
    || setweight(to_tsvector('english', app.tags_text(tags)), 'A')
    || setweight(to_tsvector('english', coalesce(body, '')), 'B')
  ) stored,
  foreign key (org_id, business_id) references public.businesses (org_id, id) on delete cascade
);
create index knowledge_items_search on public.knowledge_items using gin (search);
create index knowledge_items_org on public.knowledge_items (org_id, business_id, updated_at desc);
create trigger knowledge_items_touch before update on public.knowledge_items for each row execute function app.touch_updated_at();

alter table public.documents enable row level security;
alter table public.knowledge_items enable row level security;

create policy documents_read on public.documents for select to authenticated
  using (app.can_see_knowledge(org_id, business_id, visibility, uploaded_by));
create policy documents_insert on public.documents for insert to authenticated
  with check (uploaded_by = auth.uid() and app.is_member(org_id)
    and (business_id is null or app.can_edit_business(org_id, business_id)));
create policy documents_update on public.documents for update to authenticated
  using (app.can_see_knowledge(org_id, business_id, visibility, uploaded_by) and app.can_edit_knowledge(org_id, business_id, uploaded_by))
  with check (app.can_edit_knowledge(org_id, business_id, uploaded_by) and (business_id is null or app.can_edit_business(org_id, business_id)));
create policy documents_delete on public.documents for delete to authenticated
  using (app.can_see_knowledge(org_id, business_id, visibility, uploaded_by) and app.can_edit_knowledge(org_id, business_id, uploaded_by));

create policy knowledge_items_read on public.knowledge_items for select to authenticated
  using (app.can_see_knowledge(org_id, business_id, visibility, author_id));
create policy knowledge_items_insert on public.knowledge_items for insert to authenticated
  with check (author_type = 'human' and author_id = auth.uid() and app.is_member(org_id)
    and (business_id is null or app.can_edit_business(org_id, business_id))
    and (document_id is null or exists (select 1 from public.documents d where d.id = document_id and d.org_id = knowledge_items.org_id)));
create policy knowledge_items_update on public.knowledge_items for update to authenticated
  using (app.can_see_knowledge(org_id, business_id, visibility, author_id) and app.can_edit_knowledge(org_id, business_id, author_id))
  with check (app.can_edit_knowledge(org_id, business_id, author_id) and (business_id is null or app.can_edit_business(org_id, business_id)));
create policy knowledge_items_delete on public.knowledge_items for delete to authenticated
  using (app.can_see_knowledge(org_id, business_id, visibility, author_id) and app.can_edit_knowledge(org_id, business_id, author_id));

revoke all on public.documents, public.knowledge_items from anon, authenticated;
grant select, delete on public.documents, public.knowledge_items to authenticated;
grant insert (id, org_id, business_id, title, description, file_name, mime, size_bytes, storage_path, content_text, tags, visibility, uploaded_by)
  on public.documents to authenticated;
grant update (title, description, business_id, tags, visibility) on public.documents to authenticated;
grant insert (org_id, business_id, title, body, tags, visibility, author_id, document_id) on public.knowledge_items to authenticated;
grant update (title, body, business_id, tags, visibility) on public.knowledge_items to authenticated;

-- Private bucket: no public URLs, 20 MB per file.
insert into storage.buckets (id, name, public, file_size_limit)
values ('knowledge', 'knowledge', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- A file can be read only through a document row the user may see, and written only to a
-- path whose document row the user created first.
create policy knowledge_files_read on storage.objects for select to authenticated
  using (bucket_id = 'knowledge' and exists (select 1 from public.documents d where d.storage_path = storage.objects.name));
create policy knowledge_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'knowledge' and exists (select 1 from public.documents d
    where d.storage_path = storage.objects.name and d.uploaded_by = auth.uid()));
create policy knowledge_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'knowledge' and exists (select 1 from public.documents d
    where d.storage_path = storage.objects.name and app.can_edit_knowledge(d.org_id, d.business_id, d.uploaded_by)));

-- Claude's review (scheduled task) may summarise documents and write knowledge items.
create or replace function app.record_document_insight(p_document uuid, p_summary text, p_extracted jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.documents set summary = left(p_summary, 5000), extracted = p_extracted where id = p_document
$$;
create or replace function app.add_ai_knowledge(p_org uuid, p_business uuid, p_title text, p_body text, p_tags text[], p_sources jsonb)
returns uuid language sql security definer set search_path = '' as $$
  insert into public.knowledge_items (org_id, business_id, title, body, tags, author_type, author_id, source_refs)
  values (p_org, p_business, left(p_title, 300), left(p_body, 20000), coalesce(p_tags, '{}'), 'ai', null, coalesce(p_sources, '[]'))
  returning id
$$;
revoke all on function app.record_document_insight(uuid, text, jsonb), app.add_ai_knowledge(uuid, uuid, text, text, text[], jsonb)
  from public, anon, authenticated;
