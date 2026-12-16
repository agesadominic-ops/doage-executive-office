import Link from "next/link";
import { Mic, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/field";
import { MeetingFields } from "@/components/office/meeting-fields";
import { requireOffice } from "@/lib/context";
import { MEETING_STATUSES, SOURCES, type MeetingStatus } from "@/lib/meetings";
import { formatDateTime } from "@/lib/utils";
import { createMeeting } from "./actions";

export const metadata = { title: "Meetings" };

type Row = {
  id: string; title: string; held_at: string; business_id: string | null; status: MeetingStatus; source: keyof typeof SOURCES;
  summary: string | null; visibility: "private" | "shared"; duration_minutes: number | null;
};

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const term = (query.q ?? "").trim().slice(0, 200);
  let q = office.supabase
    .from("meetings")
    .select("id, title, held_at, business_id, status, source, summary, visibility, duration_minutes")
    .eq("org_id", office.org.id)
    .order("held_at", { ascending: false })
    .limit(100);
  if (office.selectedBusiness) q = q.eq("business_id", office.selectedBusiness.id);
  if (term) q = q.textSearch("search", term, { type: "websearch", config: "english" });
  const { data } = await q.returns<Row[]>();
  const rows = data ?? [];
  const businessName = (id: string | null) => office.businesses.find((b) => b.id === id)?.name ?? null;
  const tz = office.profile.timezone;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Executive Office</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Meetings</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Record a meeting here, or add the transcript afterwards. Your assistant writes the notes and puts tasks on your
            agenda and promises in My office.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/meetings/record"><Button variant="accent"><Mic size={16} aria-hidden /> Record</Button></Link>
          <Link href="/meetings?new=1#add"><Button variant="outline"><Upload size={16} aria-hidden /> Add transcript</Button></Link>
        </div>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <form className="flex gap-2" role="search">
        <Input name="q" defaultValue={term} placeholder="Search meetings and transcripts" aria-label="Search meetings" />
        <Button variant="outline">Search</Button>
      </form>

      <Card>
        <CardBody>
          {rows.length === 0 ? (
            <EmptyState title={term ? "No meetings match" : "No meetings yet"}>
              {term ? "Try other words." : "Record your next meeting, or add a transcript from Meet, Zoom or Teams."}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((m) => {
                const s = MEETING_STATUSES[m.status];
                return (
                  <li key={m.id} className="relative py-3.5">
                    <Link href={`/meetings/${m.id}`} className="text-[15px] font-medium text-ink after:absolute after:inset-0 hover:underline sm:text-sm">{m.title}</Link>
                    {m.summary ? <p className="mt-0.5 line-clamp-2 text-sm text-muted">{m.summary}</p> : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <Badge tone={s.tone}>{s.label}</Badge>
                      <span>{formatDateTime(m.held_at, tz)}</span>
                      {m.duration_minutes ? <span>{m.duration_minutes} min</span> : null}
                      {businessName(m.business_id) ? <span>{businessName(m.business_id)}</span> : null}
                      <span>{m.visibility === "private" ? "Only you" : "Shared"}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      {query.new ? (
        <Card>
          <div id="add" />
          <CardHeader title="Add a transcript" description="Paste it, or upload a .txt, .vtt or .srt file. Google Meet, Zoom and Teams can all export one." />
          <CardBody>
            <form action={createMeeting} className="space-y-5">
              <input type="hidden" name="source" value="paste" />
              <MeetingFields businesses={office.businesses} defaults={{ business_id: office.selectedBusiness?.id ?? null }} idPrefix="add" />
              <Field label="Transcript file" htmlFor="add-file" hint="Up to 2 MB. A file replaces anything pasted below.">
                <Input id="add-file" name="file" type="file" accept=".txt,.vtt,.srt,.md,text/plain,text/vtt" />
              </Field>
              <Field label="Or paste the transcript or your notes" htmlFor="add-transcript">
                <Textarea id="add-transcript" name="transcript" rows={10} maxLength={400000} />
              </Field>
              <Button type="submit">Save the meeting</Button>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
