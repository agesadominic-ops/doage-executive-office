import { redirect } from "next/navigation";
import { Building2, Clock, Mail, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { FEATURES, requireOffice } from "@/lib/context";
import { formatDate } from "@/lib/utils";
import { reviewOrganisation } from "./actions";

export const metadata = { title: "Sign-ups and companies" };

type Org = {
  org_id: string; name: string; slug: string; status: string; features: string[] | null; created_at: string; reviewed_at: string | null;
  owner_name: string | null; owner_email: string | null; members: number; invitations_open: number; businesses: number;
};

const TONE: Record<string, "good" | "warn" | "bad" | "neutral"> = { active: "good", pending: "warn", suspended: "bad", declined: "neutral", closed: "neutral" };
const LABEL: Record<string, string> = { active: "Approved", pending: "Waiting for you", suspended: "Paused", declined: "Declined", closed: "Closed" };

function OrgCard({ o, tz, own }: { o: Org; tz: string; own: boolean }) {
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
    </li>
  );
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  if (!office.platformAdmin) redirect("/today");
  const { data, error } = await office.supabase.rpc("admin_organisations");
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
          {others.length ? <ul className="divide-y divide-line/60">{others.map((o) => <OrgCard key={o.org_id} o={o} tz={tz} own={o.org_id === office.org.id} />)}</ul> : <EmptyState title="No companies yet" />}
        </CardBody>
      </Card>
    </div>
  );
}
