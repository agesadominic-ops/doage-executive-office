import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { MeetingFields } from "@/components/office/meeting-fields";
import { requireOffice } from "@/lib/context";
import { MEETING_STATUSES, SOURCES, type MeetingStatus } from "@/lib/meetings";
import { formatDate, formatDateTime } from "@/lib/utils";
import { deleteMeeting, updateMeeting } from "../actions";

export const metadata = { title: "Meeting" };

type Meeting = {
  id: string; title: string; held_at: string; duration_minutes: number | null; participants: string | null; business_id: string | null;
  source: keyof typeof SOURCES; transcript: string; visibility: "private" | "shared"; status: MeetingStatus; summary: string | null;
  key_points: string[]; decisions: string[]; open_questions: string[];
  action_items: Array<{ title: string; owner?: string; due_date?: string }>; notes_at: string | null; created_by: string;
};

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted">{title}</h3>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-ink">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  );
}

export default async function MeetingPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const office = await requireOffice();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: m } = await office.supabase
    .from("meetings")
    .select("id, title, held_at, duration_minutes, participants, business_id, source, transcript, visibility, status, summary, key_points, decisions, open_questions, action_items, notes_at, created_by")
    .eq("id", id)
    .maybeSingle<Meeting>();
  if (!m) notFound();
  const { data: promises } = await office.supabase
    .from("commitments").select("id, direction, description, counterpart, due_date, status").eq("meeting_id", m.id)
    .returns<Array<{ id: string; direction: "mine" | "theirs"; description: string; counterpart: string | null; due_date: string | null; status: string }>>();
  const tz = office.profile.timezone;
  const mine = m.created_by === office.user.id;
  const business = office.businesses.find((b) => b.id === m.business_id);
  const s = MEETING_STATUSES[m.status];
  const local = new Date(new Date(m.held_at).getTime() + 3 * 3600_000).toISOString().slice(0, 16);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/meetings" className="text-sm text-muted hover:text-ink">← Meetings</Link>
        <h1 className="mt-1 text-3xl sm:text-4xl font-semibold text-navy-900">{m.title}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <Badge tone={s.tone}>{s.label}</Badge>
          <span>{formatDateTime(m.held_at, tz)}</span>
          {m.duration_minutes ? <span>{m.duration_minutes} min</span> : null}
          {business ? <Link href={`/businesses/${business.slug}`} className="underline">{business.name}</Link> : null}
          <span>{SOURCES[m.source]}</span>
          <span>{m.visibility === "private" ? "Only you can see it" : "Shared with the business"}</span>
        </div>
        {m.participants ? <p className="mt-1 text-sm text-muted">With {m.participants}</p> : null}
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Notes" description={m.notes_at ? `Written by your assistant on ${formatDateTime(m.notes_at, tz)}. Check them against the transcript.` : undefined} />
        <CardBody className="space-y-5">
          {m.status === "awaiting_notes" ? (
            <p className="text-sm text-muted">Your assistant writes the notes at the next review: 6:43, 12:43 or 17:43 Nairobi time.</p>
          ) : (
            <>
              {m.summary ? <p className="whitespace-pre-line text-sm text-ink">{m.summary}</p> : null}
              <List title="Key points" items={m.key_points} />
              <List title="Decisions" items={m.decisions} />
              {m.action_items.length ? (
                <div>
                  <h3 className="text-xs font-medium uppercase tracking-wide text-muted">Action items (added to the <Link href="/agenda" className="underline">agenda</Link>)</h3>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-ink">
                    {m.action_items.map((a, i) => (
                      <li key={i}>{a.title}{a.owner ? ` · ${a.owner}` : ""}{a.due_date ? ` · by ${formatDate(a.due_date)}` : ""}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {promises?.length ? (
                <div>
                  <h3 className="text-xs font-medium uppercase tracking-wide text-muted">Promises (in <Link href="/office" className="underline">My office</Link>)</h3>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-ink">
                    {promises.map((c) => (
                      <li key={c.id}>
                        {c.direction === "mine" ? "You: " : `${c.counterpart ?? "They"}: `}{c.description}
                        {c.due_date ? ` · by ${formatDate(c.due_date)}` : ""}{c.status !== "open" ? ` · ${c.status}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <List title="Open questions" items={m.open_questions} />
            </>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Transcript" />
        <CardBody>
          <details>
            <summary className="cursor-pointer text-sm text-navy-700">Show the transcript ({m.transcript.length.toLocaleString("en-KE")} characters)</summary>
            <pre className="mt-3 max-h-[32rem] overflow-auto whitespace-pre-wrap break-words font-sans text-sm text-ink">{m.transcript}</pre>
          </details>
        </CardBody>
      </Card>

      {mine ? (
        <Card>
          <CardHeader title="Edit details" />
          <CardBody className="space-y-6">
            <form action={updateMeeting} className="space-y-5">
              <input type="hidden" name="id" value={m.id} />
              <MeetingFields businesses={office.businesses} idPrefix="edit" defaults={{ ...m, held_at: local }} />
              <Button type="submit" variant="outline">Save details</Button>
            </form>
            <form action={deleteMeeting} className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
              <input type="hidden" name="id" value={m.id} />
              <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" name="confirm" value="yes" /> Delete this meeting and its transcript</label>
              <Button type="submit" variant="danger" size="sm">Delete</Button>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
