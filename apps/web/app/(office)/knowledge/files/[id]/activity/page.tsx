import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download, Eye } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, EmptyState } from "@/components/ui/card";
import { requireOffice } from "@/lib/context";
import { formatDateTime } from "@/lib/utils";

export const metadata = { title: "Who opened it" };

type Entry = {
  id: string; email: string | null; action: "view" | "download"; ip: string | null; device: string | null;
  city: string | null; region: string | null; country: string | null; watermarked: boolean; created_at: string;
};

const countryName = new Intl.DisplayNames(["en"], { type: "region" });
function place(e: Entry) {
  let country = e.country;
  if (country && /^[A-Z]{2}$/.test(country)) {
    try { country = countryName.of(country) ?? country; } catch { /* keep the code */ }
  }
  return [e.city, country].filter(Boolean).join(", ");
}

export default async function DocumentActivityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const office = await requireOffice();
  const { data: doc } = await office.supabase.from("documents").select("id, title, file_name").eq("id", id).maybeSingle<{ id: string; title: string; file_name: string }>();
  if (!doc) notFound();
  const { data, error } = await office.supabase.from("document_access_log")
    .select("id, email, action, ip, device, city, region, country, watermarked, created_at")
    .eq("document_id", id).order("created_at", { ascending: false }).limit(500).returns<Entry[]>();
  const entries = data ?? [];
  const people = new Set(entries.map((e) => e.email ?? "unknown"));
  const tz = office.profile.timezone;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/knowledge" className="inline-flex items-center gap-1 text-xs text-muted hover:text-navy-900"><ArrowLeft size={12} /> Knowledge Centre</Link>
        <h1 className="mt-1 text-3xl sm:text-4xl font-semibold text-navy-900">Who opened it</h1>
        <p className="mt-1 text-sm text-muted">{doc.title} · {doc.file_name}</p>
      </div>
      <Card>
        <CardHeader
          title={`${entries.length} open${entries.length === 1 ? "" : "s"} by ${people.size} ${people.size === 1 ? "person" : "people"}`}
          description="Place is approximate, worked out from the device's internet address. Only the person who uploaded the document, editors of its business and people with audit access can see this."
        />
        <CardBody>
          {error ? <p className="text-sm text-danger">Only the person who uploaded this document, or someone who can edit it, can see who opened it.</p>
            : entries.length === 0 ? <EmptyState title="Nobody has opened it yet">Every view and download appears here.</EmptyState> : (
              <ul className="divide-y divide-line">
                {entries.map((e) => (
                  <li key={e.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium text-ink">
                        {e.action === "download" ? <Download size={14} className="text-gold-600" /> : <Eye size={14} className="text-gold-600" />}
                        <span className="truncate">{e.email ?? "Unknown person"}</span>
                        <span className="font-normal text-muted">{e.action === "download" ? "downloaded" : "viewed"}</span>
                      </p>
                      <p className="text-xs text-muted">
                        {[e.device, e.ip ? `IP ${e.ip}` : null, place(e)].filter(Boolean).join(" · ") || "No device details"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted">
                      {e.watermarked ? <Badge tone="good">Watermarked</Badge> : <Badge>No watermark</Badge>}
                      <span>{formatDateTime(e.created_at, tz)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
        </CardBody>
      </Card>
    </div>
  );
}
