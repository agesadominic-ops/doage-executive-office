import Link from "next/link";
import { Card, CardBody, EmptyState } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { requireOffice } from "@/lib/context";
import { cn, formatDateTime } from "@/lib/utils";

export const metadata = { title: "Mail" };

type Row = {
  id: string;
  account_id: string;
  from_name: string | null;
  from_address: string | null;
  subject: string | null;
  snippet: string | null;
  sent_at: string | null;
  is_read: boolean;
  has_attachments: boolean;
};

const PAGE = 50;

export default async function MailPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const office = await requireOffice();
  const page = Math.max(0, Number(params.page ?? 0) || 0);
  const { data: accounts } = await office.supabase
    .from("mail_accounts")
    .select("id, email_address, label, last_synced_at")
    .eq("org_id", office.org.id)
    .order("created_at")
    .returns<Array<{ id: string; email_address: string; label: string | null; last_synced_at: string | null }>>();
  const accountId = accounts?.some((a) => a.id === params.account) ? params.account! : null;

  let q = office.supabase
    .from("mail_messages")
    .select("id, account_id, from_name, from_address, subject, snippet, sent_at, is_read, has_attachments")
    .eq("org_id", office.org.id)
    .order("sent_at", { ascending: false, nullsFirst: false })
    .range(page * PAGE, page * PAGE + PAGE);
  if (accountId) q = q.eq("account_id", accountId);
  const term = (params.q ?? "").trim().slice(0, 100);
  if (term) {
    const like = `%${term.replace(/[%_,()]/g, " ")}%`;
    q = q.or(`subject.ilike.${like},from_address.ilike.${like},from_name.ilike.${like},snippet.ilike.${like}`);
  }
  const { data } = await q.returns<Row[]>();
  const rows = (data ?? []).slice(0, PAGE);
  const hasMore = (data ?? []).length > PAGE;
  const byId = new Map((accounts ?? []).map((a) => [a.id, a.label ?? a.email_address]));
  const tz = office.profile.timezone;
  const link = (over: Record<string, string | number | null>) => {
    const sp = new URLSearchParams();
    const merged = { account: accountId, q: term || null, page: null as number | null, ...over };
    for (const [k, v] of Object.entries(merged)) if (v !== null && v !== "" && v !== 0) sp.set(k, String(v));
    const s = sp.toString();
    return s ? `/mail?${s}` : "/mail";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Executive Office</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Mail</h1>
        </div>
        <Link href="/settings/mail"><Button variant="outline">Mail accounts</Button></Link>
      </div>

      {(accounts ?? []).length === 0 ? (
        <EmptyState title="No mailboxes connected">
          <Link className="underline" href="/settings/mail">Connect a mailbox</Link> to see your mail here.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Link href={link({ account: null })} className={cn("rounded-full border px-3 py-1", !accountId ? "border-navy-900 bg-navy-900 text-ivory-100" : "border-line")}>All mailboxes</Link>
            {(accounts ?? []).map((a) => (
              <Link key={a.id} href={link({ account: a.id })} className={cn("rounded-full border px-3 py-1", accountId === a.id ? "border-navy-900 bg-navy-900 text-ivory-100" : "border-line")}>
                {a.label ?? a.email_address}
              </Link>
            ))}
            <form className="ml-auto flex gap-2" action="/mail">
              {accountId ? <input type="hidden" name="account" value={accountId} /> : null}
              <input name="q" defaultValue={term} placeholder="Search subject or sender" className="h-10 w-full sm:h-9 sm:w-56 rounded-lg border border-line px-3" />
              <Button type="submit" size="sm" variant="outline">Search</Button>
            </form>
          </div>
          <Card>
            <CardBody className="p-0">
              {rows.length === 0 ? (
                <div className="p-5"><EmptyState title={term ? "No messages match" : "No mail synced yet"}>{term ? null : "Mail appears after the next scheduled sync."}</EmptyState></div>
              ) : (
                <ul className="divide-y divide-line">
                  {rows.map((m) => (
                    <li key={m.id}>
                      <Link href={`/mail/${m.id}`} className="grid gap-1 px-5 py-3 hover:bg-ivory-50 sm:grid-cols-[220px_1fr_auto] sm:gap-4">
                        <span className={cn("truncate text-sm", m.is_read ? "text-muted" : "font-semibold text-ink")}>{m.from_name || m.from_address || "Unknown sender"}</span>
                        <span className="min-w-0 truncate text-sm">
                          <span className={m.is_read ? "text-ink" : "font-semibold text-ink"}>{m.subject || "(no subject)"}</span>
                          <span className="text-muted"> · {m.snippet}</span>
                        </span>
                        <span className="text-xs text-muted">
                          {accountId ? null : <span className="mr-2">{byId.get(m.account_id)}</span>}
                          {m.sent_at ? formatDateTime(m.sent_at, tz) : ""}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
          <div className="flex justify-between text-sm">
            {page > 0 ? <Link className="underline" href={link({ page: page - 1 })}>Newer</Link> : <span />}
            {hasMore ? <Link className="underline" href={link({ page: page + 1 })}>Older</Link> : null}
          </div>
        </>
      )}
    </div>
  );
}
