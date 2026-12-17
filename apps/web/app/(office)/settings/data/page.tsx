import { Download, FileSpreadsheet, ShieldCheck } from "lucide-react";
import { buttonVariants, Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { requireOffice } from "@/lib/context";
import { EXPORTS } from "@/lib/exports";
import { cn, formatDateTime } from "@/lib/utils";
import { makeBackup } from "./actions";

export const metadata = { title: "Data and backups" };

type Backup = { id: string; path: string; size_bytes: number; rows_total: number; kind: "monthly" | "manual"; created_at: string };

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

export default async function DataPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const office = await requireOffice();
  const owner = office.can("org.owner");
  const { data: rows } = owner
    ? await office.supabase.from("data_backups").select("id, path, size_bytes, rows_total, kind, created_at")
      .eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(30).returns<Backup[]>()
    : { data: [] as Backup[] };
  const backups = rows ?? [];
  const signed = backups.length
    ? (await office.supabase.storage.from("backups").createSignedUrls(backups.map((b) => b.path), 600, { download: true })).data ?? []
    : [];
  const link = (path: string) => signed.find((s) => s.path === path)?.signedUrl ?? null;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Data and backups</h1>
      </div>
      {params.error ? <Notice tone="error">{params.error}</Notice> : null}
      {params.notice ? <Notice tone="success">{params.notice}</Notice> : null}

      <Card>
        <CardHeader title="Download to Excel" description="Each file holds only what you can see in the app. Open it in Excel, Google Sheets or Numbers." />
        <CardBody>
          <div className="grid gap-2 sm:grid-cols-2">
            {EXPORTS.map((e) => (
              <a key={e.key} href={`/export/${e.key}`} download className={cn(buttonVariants({ variant: "outline" }), "justify-start")}>
                <FileSpreadsheet size={16} className="text-gold-600" /> {e.label}
              </a>
            ))}
          </div>
          <a href="/export/all" download className={cn(buttonVariants(), "mt-3")}><Download size={16} /> Everything in one file</a>
        </CardBody>
      </Card>

      {owner ? (
        <Card>
          <CardHeader title="Backups"
            description="A full copy of the company's data is saved on the 1st of every month and kept for 12 months. Backups you ask for are kept for 30 days. Only owners can see them."
            action={<form action={makeBackup}><Button type="submit" size="sm" variant="outline">Back up now</Button></form>} />
          <CardBody>
            {backups.length === 0 ? (
              <EmptyState title="No backups yet" icon={<ShieldCheck size={20} />}>The first one is made on the 1st of next month, or tap Back up now.</EmptyState>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {backups.map((b) => {
                  const href = link(b.path);
                  return (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span>
                        <span className="font-medium text-ink">{formatDateTime(b.created_at, office.profile.timezone)}</span>{" "}
                        <Badge tone={b.kind === "monthly" ? "gold" : "neutral"}>{b.kind === "monthly" ? "Monthly" : "On request"}</Badge>
                        <span className="block text-muted">{b.rows_total.toLocaleString("en-GB")} records · {size(b.size_bytes)}</span>
                      </span>
                      {href ? <a href={href} className={buttonVariants({ variant: "ghost", size: "sm" })}><Download size={14} /> Download</a> : null}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted">A backup is a compressed file with every record. Keep downloaded copies somewhere safe: they include private notes and contact details.</p>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
