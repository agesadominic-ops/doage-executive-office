import Link from "next/link";
import { Card, CardBody, CardHeader, EmptyState } from "@/components/ui/card";
import { requireOffice, requirePermission } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { formatDateTime } from "@/lib/utils";

export const metadata = { title: "Audit log" };
const PAGE = 50;

type Event = { id: string; actor_type: string; actor_id: string | null; action: string; target_type: string | null; metadata: Record<string, unknown>; created_at: string };

function describe(e: Event) {
  const m = e.metadata ?? {};
  const name = (m.name ?? m.email ?? m.full_name ?? m.title) as string | undefined;
  return name ? `${e.action} · ${name}` : e.action;
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  requirePermission(office, "audit.read", "/today");
  const page = Math.max(0, Number(query.page ?? 0) || 0);
  const [{ data: events, error }, people] = await Promise.all([
    office.supabase.from("audit_events").select("id, actor_type, actor_id, action, target_type, metadata, created_at").eq("org_id", office.org.id).order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE).returns<Event[]>(),
    listPeople(office),
  ]);
  if (error) throw new Error(error.message);
  const rows = (events ?? []).slice(0, PAGE);
  const hasMore = (events ?? []).length > PAGE;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Audit log</h1>
        <p className="mt-1 text-sm text-muted">Append-only record of access and administrative changes. Nobody, including owners, can edit or delete it.</p>
      </div>
      <Card>
        <CardHeader title="Events" description={`Page ${page + 1}`} />
        <CardBody>
          {rows.length === 0 ? <EmptyState title="No events yet" /> : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
                <tr><th className="px-2 py-2">When</th><th className="px-2 py-2">Who</th><th className="px-2 py-2">What</th></tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className="border-b border-line/60">
                    <td className="whitespace-nowrap px-2 py-2 text-muted">{formatDateTime(e.created_at, office.profile.timezone)}</td>
                    <td className="px-2 py-2">{e.actor_type === "user" ? people.find((p) => p.userId === e.actor_id)?.name ?? "Former member" : e.actor_type}</td>
                    <td className="px-2 py-2">{describe(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mt-4 flex justify-between text-sm">
            {page > 0 ? <Link className="underline" href={`/settings/audit?page=${page - 1}`}>Newer</Link> : <span />}
            {hasMore ? <Link className="underline" href={`/settings/audit?page=${page + 1}`}>Older</Link> : null}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
