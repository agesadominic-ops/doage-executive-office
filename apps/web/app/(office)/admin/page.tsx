import { redirect } from "next/navigation";
import { Building2, Clock, Mail, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { FEATURES, requireOffice } from "@/lib/context";
import { formatDate } from "@/lib/utils";
import { renameOrganisation, reviewOrganisation, saveLimits } from "./actions";

export const metadata = { title: "Sign-ups and companies" };

type Org = {
  org_id: string; name: string; slug: string; status: string; features: string[] | null; created_at: string; reviewed_at: string | null;
  owner_name: string | null; owner_email: string | null; members: number; invitations_open: number; businesses: number;
};

type Usage = { org_id: string; limits: Record<string, number>; usage: Record<string, number> };

const LIMITS = [
  { key: "seats", label: "People", hint: "members plus open invitations" },
  { key: "storage_mb", label: "Files (MB)", hint: "documents and decision attachments" },
  { key: "reviews_month", label: "AI reviews a month", hint: "matters sent to the committee" },
] as const;

function LimitsForm({ u }: { u?: Usage }) {
  const limits = u?.limits ?? {};
  const usage = u?.usage ?? {};
  const set = LIMITS.filter((l) => limits[l.key] != null).length;
  return (
    <details className="mt-3 rounded-xl border border-line/70 bg-ivory-50/60 px-3 py-2 text-sm">
      <summary className="cursor-pointer select-none font-medium text-navy-900">
        Usage and limits {set ? <Badge tone="neutral">{set} set</Badge> : <span className="text-xs font-normal text-muted">(no limits)</span>}
      </summary>
      <form action={saveLimits} className="mt-3 space-y-3">
        <input type="hidden" name="org_id" value={u?.org_id ?? ""} />
        <div className="grid gap-3 sm:grid-cols-3">
          {LIMITS.map((l) => {
            const used = Number(usage[l.key] ?? 0);
            const max = limits[l.key];
            const full = max != null && used >= max;
            return (
              <label key={l.key} className="space-y-1">
                <span className="block text-xs font-medium text-ink">{l.label}</span>
                <input type="number" min={l.key === "reviews_month" ? 0 : 1} name={l.key} defaultValue={max ?? ""} placeholder="No limit"
                  className="h-10 w-full rounded-xl border border-line bg-white px-3 text-sm focus:border-gold-500 focus:outline-none focus:ring-4 focus:ring-gold-100" />
                <span className={`block text-xs ${full ? "font-medium text-danger" : "text-muted"}`}>Using {used}{max != null ? ` of ${max}` : ""} · {l.hint}</span>
              </label>
            );
          })}
        </div>
        <p className="text-xs text-muted">Leave a box empty for no limit. Limits only stop new use; nothing already there is removed.</p>
        <Button type="submit" size="sm" variant="outline">Save limits</Button>
      </form>
    </details>
  );
}

const TONE: Record<string, "good" | "warn" | "bad" | "neutral"> = { active: "good", pending: "warn", suspended: "bad", declined: "neutral", closed: "neutral" };
const LABEL: Record<string, string> = { active: "Approved", pending: "Waiting for you", suspended: "Paused", declined: "Declined", closed: "Closed" };

function OrgCard({ o, tz, own, u }: { o: Org; tz: string; own: boolean; u?: Usage }) {
  return (
    <li className="py-4">
      <form action={reviewOrganisation} className="space-y-3">
        <input type="hidden" name="org_id" value={o.org_id} />
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-semibold text-ink">{o.name} <Badge tone={TONE[o.status] ?? "neutral"}>{LABEL[o.status] ?? o.status}</Badge></p>
            <p className="text-xs text-muted">{o.owner_name ?? "Unknown"}{o.owner_email ? ` · ${o.owner_email}` : ""} · signed up {formatDate(o.created_at.slice(0, 10), tz)}</p>
          </div>
          <p className="flex gap-3 text-xs text-muted">
            <span className="inline-flex items-center gap-1"><Users size={13} /> {o.members}</span>
            <span className="inline-flex items-center gap-1"><Mail size={13} /> {o.invitations_open} invited</span>
            <span className="inline-flex items-center gap-1"><Building2 size={13} /> {o.businesses}</span>
          </p>
        </div>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <legend className="mb-1 text-xs font-medium text-muted">Private features this company may use</legend>
          {FEATURES.map((f) => (
            <label key={f.key} className="inline-flex items-center gap-2">
              <input type="checkbox" name={`f_${f.key}`} defaultChecked={o.status === "pending" ? false : !o.features || o.features.includes(f.key)} className="size-4 accent-navy-900" />
              {f.label}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="status" value="active" size="sm">{o.status === "active" ? "Save features" : "Approve"}</Button>
          {o.status === "pending" ? <Button type="submit" name="status" value="declined" size="sm" variant="outline">Decline</Button> : null}
          {o.status === "active" && !own ? <Button type="submit" name="status" value="suspended" size="sm" variant="ghost" className="text-danger">Pause access</Button> : null}
        </div>
      </form>
      <details className="mt-3 rounded-lg border border-line px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium text-navy-900">Rename company</summary>
        <form action={renameOrganisation} className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="org_id" value={o.org_id} />
          <input name="name" defaultValue={o.name} required minLength={2} maxLength={120} aria-label="Company name"
            className="h-11 min-w-0 flex-1 rounded-md border border-line bg-white px-3 sm:h-10" />
          <Button type="submit" size="sm">Save name</Button>
        </form>
        <p className="mt-2 text-xs text-muted">To rename a business inside a company (for example Prova Help), open it from Portfolio and use Business details.</p>
      </details>
      {o.status === "active" || o.status === "suspended" ? <LimitsForm u={u} /> : null}
    </li>
  );
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  if (!office.platformAdmin) redirect("/today");
  const [{ data, error }, { data: usageRows }] = await Promise.all([
    office.supabase.rpc("admin_organisations"),
    office.supabase.rpc("admin_usage"),
  ]);
  const usage = new Map(((usageRows ?? []) as Usage[]).map((u) => [u.org_id, u]));
  const orgs = (data ?? []) as Org[];
  const pending = orgs.filter((o) => o.status === "pending");
  const others = orgs.filter((o) => o.status !== "pending");
  const tz = office.profile.timezone;
  const people = orgs.reduce((n, o) => n + o.members, 0);
  const invited = orgs.reduce((n, o) => n + o.invitations_open, 0);

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Sign-ups and companies</h1>
        <p className="mt-1 text-sm text-muted">Every company that signs up waits here until you approve it and choose what it can use.</p>
      </div>
      {query.error || error ? <Notice tone="error">{query.error ?? error?.message}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Waiting for you", value: pending.length, tone: pending.length ? "text-warning" : "text-navy-900" },
          { label: "Companies", value: orgs.filter((o) => o.status === "active").length, tone: "text-navy-900" },
          { label: "People", value: people, tone: "text-navy-900" },
          { label: "Invitations open", value: invited, tone: "text-navy-900" },
        ].map((s) => (
          <Card key={s.label} className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted">{s.label}</p>
            <p className={`mt-1 font-display text-4xl font-semibold leading-none sm:text-3xl ${s.tone}`}>{s.value}</p>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader title="Waiting for approval" description="Approve to open their office. Tick only the private features you want them to have." />
        <CardBody>
          {pending.length ? <ul className="divide-y divide-line/60">{pending.map((o) => <OrgCard key={o.org_id} o={o} tz={tz} own={o.org_id === office.org.id} />)}</ul>
            : <EmptyState title="Nobody is waiting"><span className="inline-flex items-center gap-1"><Clock size={14} /> New sign-ups will appear here, and you&apos;ll get an alert.</span></EmptyState>}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="All companies" />
        <CardBody>
          {others.length ? <ul className="divide-y divide-line/60">{others.map((o) => <OrgCard key={o.org_id} o={o} tz={tz} own={o.org_id === office.org.id} u={usage.get(o.org_id)} />)}</ul> : <EmptyState title="No companies yet" />}
        </CardBody>
      </Card>
    </div>
  );
}
