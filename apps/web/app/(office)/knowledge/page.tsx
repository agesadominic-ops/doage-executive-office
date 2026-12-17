import Link from "next/link";
import { Download, Eye, FileText, Lightbulb, Lock, Search, Sparkles, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { ACCEPT, formatBytes } from "@/lib/knowledge";
import { formatDateTime } from "@/lib/utils";
import { addKnowledge, deleteDocument, deleteKnowledge, updateKnowledge, uploadDocument } from "./actions";

export const metadata = { title: "Knowledge Centre" };

type Doc = {
  id: string; title: string; description: string | null; file_name: string; size_bytes: number; summary: string | null;
  tags: string[]; visibility: string; business_id: string | null; uploaded_by: string; created_at: string;
};
type Item = {
  id: string; title: string; body: string; tags: string[]; visibility: string; business_id: string | null;
  author_type: "human" | "ai"; author_id: string | null; updated_at: string;
};

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const q = (query.q ?? "").trim().slice(0, 200);
  const tab = query.tab === "documents" || query.tab === "knowledge" ? query.tab : "all";

  let dq = office.supabase.from("documents").select("id, title, description, file_name, size_bytes, summary, tags, visibility, business_id, uploaded_by, created_at").eq("org_id", office.org.id);
  let kq = office.supabase.from("knowledge_items").select("id, title, body, tags, visibility, business_id, author_type, author_id, updated_at").eq("org_id", office.org.id);
  if (q) {
    dq = dq.textSearch("search", q, { type: "websearch", config: "english" });
    kq = kq.textSearch("search", q, { type: "websearch", config: "english" });
  }
  if (office.selectedBusiness) {
    dq = dq.eq("business_id", office.selectedBusiness.id);
    kq = kq.eq("business_id", office.selectedBusiness.id);
  }
  const [{ data: docRows }, { data: itemRows }] = await Promise.all([
    tab === "knowledge" ? Promise.resolve({ data: [] as Doc[] }) : dq.order("created_at", { ascending: false }).limit(100).returns<Doc[]>(),
    tab === "documents" ? Promise.resolve({ data: [] as Item[] }) : kq.order("updated_at", { ascending: false }).limit(100).returns<Item[]>(),
  ]);
  const docs = docRows ?? [];
  const items = itemRows ?? [];
  const businessName = (id: string | null) => office.businesses.find((b) => b.id === id)?.name ?? null;
  const editable = new Set(office.businesses.map((b) => b.id));
  const tabLink = (t: string) => `/knowledge?${new URLSearchParams({ ...(q ? { q } : {}), ...(t === "all" ? {} : { tab: t }) }).toString()}`;

  const businessSelect = (id: string, value: string | null = office.selectedBusiness?.id ?? null) => (
    <Select id={id} name="business_id" defaultValue={value ?? ""}>
      <option value="">Whole organisation</option>
      {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </Select>
  );
  const visibilitySelect = (id: string, value = "shared") => (
    <Select id={id} name="visibility" defaultValue={value}>
      <option value="shared">Everyone who can see the business</option>
      <option value="private">Only me</option>
    </Select>
  );

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Knowledge Centre</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Documents and institutional memory</h1>
        <p className="mt-1 text-sm text-muted">
          {office.selectedBusiness ? `Showing ${office.selectedBusiness.name}.` : "Across every business you can see."} Files are private to your organisation and follow each business&apos;s access rules.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <form className="flex gap-2" role="search">
        {tab !== "all" ? <input type="hidden" name="tab" value={tab} /> : null}
        <label htmlFor="q" className="sr-only">Search</label>
        <Input id="q" name="q" defaultValue={q} placeholder='Search documents and knowledge, for example "distribution agreement" or exclusivity -draft' maxLength={200} />
        <Button type="submit"><Search size={16} /> Search</Button>
      </form>

      <nav className="flex gap-1 border-b border-line" aria-label="Knowledge sections">
        {[["all", "Everything"], ["documents", "Documents"], ["knowledge", "Knowledge"]].map(([t, label]) => (
          <Link key={t} href={tabLink(t!)} aria-current={tab === t ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? "border-gold-500 font-medium text-navy-900" : "border-transparent text-muted hover:text-ink"}`}>
            {label}
          </Link>
        ))}
      </nav>

      {q && docs.length === 0 && items.length === 0 ? <EmptyState title={`Nothing found for "${q}"`}>Try fewer or different words.</EmptyState> : null}

      {tab !== "knowledge" && (docs.length > 0 || !q) ? (
        <Card>
          <CardHeader title="Documents" description={q ? `${docs.length} matching` : "Most recent first"} />
          <CardBody>
            {docs.length === 0 ? <EmptyState title="No documents yet">Upload contracts, decks, policies and reports below.</EmptyState> : (
              <ul className="divide-y divide-line">
                {docs.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <a href={`/knowledge/files/${d.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 font-medium text-ink hover:underline">
                        <FileText size={16} className="text-gold-600" /> {d.title}
                      </a>
                      {d.summary || d.description ? <p className="mt-1 line-clamp-2 text-sm text-muted">{d.summary ?? d.description}</p> : null}
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span>{d.file_name} · {formatBytes(d.size_bytes)}</span>
                        <span>{formatDateTime(d.created_at, tz)}</span>
                        {businessName(d.business_id) ? <Badge>{businessName(d.business_id)}</Badge> : <Badge>Organisation</Badge>}
                        {d.visibility === "private" ? <span className="inline-flex items-center gap-1"><Lock size={12} /> Only you</span> : null}
                        {d.summary ? <Badge tone="gold">AI summary</Badge> : null}
                        {d.tags.map((t) => <span key={t}>#{t}</span>)}
                      </p>
                      <p className="mt-1.5 flex flex-wrap items-center gap-3 text-xs">
                        <a href={`/knowledge/files/${d.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-navy-700 hover:underline"><Eye size={12} /> View</a>
                        <a href={`/knowledge/files/${d.id}?download=1`} className="inline-flex items-center gap-1 text-navy-700 hover:underline"><Download size={12} /> Download</a>
                        {d.uploaded_by === office.user.id || (d.business_id && editable.has(d.business_id)) || office.can("audit.read") ? (
                          <Link href={`/knowledge/files/${d.id}/activity`} className="inline-flex items-center gap-1 text-navy-700 hover:underline"><Users size={12} /> Who opened it</Link>
                        ) : null}
                      </p>
                    </div>
                    {d.uploaded_by === office.user.id || (d.business_id && editable.has(d.business_id)) ? (
                      <form action={deleteDocument}>
                        <input type="hidden" name="id" value={d.id} />
                        <button className="rounded-md p-1 text-muted hover:text-danger" aria-label={`Delete ${d.title}`}><Trash2 size={14} /></button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      ) : null}

      {tab !== "documents" && (items.length > 0 || !q) ? (
        <Card>
          <CardHeader title="Knowledge" description="Facts, terms, decisions and how-tos worth remembering. Your Executive Assistant adds what it learns from your mail." />
          <CardBody>
            {items.length === 0 ? <EmptyState title="No knowledge recorded yet" /> : (
              <ul className="grid gap-3 md:grid-cols-2">
                {items.map((k) => {
                  const canEdit = k.author_id === office.user.id;
                  return (
                    <li key={k.id} className="rounded-lg border border-line p-4">
                      <details>
                        <summary className="cursor-pointer list-none">
                          <p className="flex items-center gap-2 font-medium text-ink">
                            {k.author_type === "ai" ? <Sparkles size={14} className="text-gold-600" /> : <Lightbulb size={14} className="text-gold-600" />} {k.title}
                          </p>
                          <p className="mt-1 line-clamp-4 whitespace-pre-line text-sm text-muted">{k.body}</p>
                          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                            {businessName(k.business_id) ? <Badge>{businessName(k.business_id)}</Badge> : <Badge>Organisation</Badge>}
                            {k.author_type === "ai" ? <Badge tone="gold">From your assistant</Badge> : null}
                            {k.visibility === "private" ? <span className="inline-flex items-center gap-1"><Lock size={12} /> Only you</span> : null}
                            {k.tags.map((t) => <span key={t}>#{t}</span>)}
                            <span>Updated {formatDateTime(k.updated_at, tz)}</span>
                          </p>
                        </summary>
                        <div className="mt-3 whitespace-pre-line border-t border-line pt-3 text-sm">{k.body}</div>
                        {canEdit ? (
                          <>
                            <form action={updateKnowledge} className="mt-3 space-y-2 border-t border-line pt-3">
                              <input type="hidden" name="id" value={k.id} />
                              <Input name="title" defaultValue={k.title} required minLength={2} maxLength={300} aria-label="Title" />
                              <Textarea name="body" defaultValue={k.body} rows={6} required maxLength={20000} aria-label="Text" />
                              <Input name="tags" defaultValue={k.tags.join(", ")} aria-label="Tags" placeholder="Tags, separated by commas" />
                              <div className="grid gap-2 sm:grid-cols-2">{businessSelect(`kb-${k.id}`, k.business_id)}{visibilitySelect(`kv-${k.id}`, k.visibility)}</div>
                              <Button type="submit" size="sm">Save</Button>
                            </form>
                            <form action={deleteKnowledge} className="mt-2">
                              <input type="hidden" name="id" value={k.id} />
                              <button className="inline-flex items-center gap-1 text-xs text-muted hover:text-danger"><Trash2 size={12} /> Delete</button>
                            </form>
                          </>
                        ) : null}
                      </details>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Upload a document" description="PDF, Word, Excel, PowerPoint, text, CSV or images, up to 4 MB. Words in text and CSV files are searchable." />
          <CardBody>
            <form action={uploadDocument} className="space-y-3">
              <Field label="File" htmlFor="file"><Input id="file" name="file" type="file" accept={ACCEPT} required className="h-auto py-2" /></Field>
              <Field label="Title" htmlFor="d-title" hint="Leave blank to use the file name."><Input id="d-title" name="title" maxLength={300} /></Field>
              <Field label="What it is" htmlFor="d-desc"><Textarea id="d-desc" name="description" rows={2} maxLength={5000} /></Field>
              <Field label="Tags" htmlFor="d-tags"><Input id="d-tags" name="tags" placeholder="contract, nda, samsung" /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Belongs to" htmlFor="d-business">{businessSelect("d-business")}</Field>
                <Field label="Who can see it" htmlFor="d-vis">{visibilitySelect("d-vis")}</Field>
              </div>
              <Button type="submit">Upload</Button>
            </form>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Write something down" description="Terms agreed, how a process works, a decision and why. It becomes searchable for your team." />
          <CardBody>
            <form action={addKnowledge} className="space-y-3">
              <Field label="Title" htmlFor="k-title"><Input id="k-title" name="title" required minLength={2} maxLength={300} placeholder="Samsung Screen Shield pilot terms" /></Field>
              <Field label="Text" htmlFor="k-body"><Textarea id="k-body" name="body" rows={6} required maxLength={20000} /></Field>
              <Field label="Tags" htmlFor="k-tags"><Input id="k-tags" name="tags" placeholder="devicera, pricing" /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Belongs to" htmlFor="k-business">{businessSelect("k-business")}</Field>
                <Field label="Who can see it" htmlFor="k-vis">{visibilitySelect("k-vis")}</Field>
              </div>
              <Button type="submit">Save</Button>
            </form>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
