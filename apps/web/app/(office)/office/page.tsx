import Link from "next/link";
import { ArrowDown, ArrowUp, Check, Pin, RotateCcw, Trash2 } from "lucide-react";
import { todayIn } from "@doage/core";
import { COMMITMENT_COLUMNS, CommitmentList, type CommitmentRow } from "@/components/office/commitment-list";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { daysFromNow, formatDateTime } from "@/lib/utils";
import {
  addCommitment,
  addNote,
  addPriority,
  deleteNote,
  deletePriority,
  movePriority,
  setCommitmentStatus,
  setPriorityDone,
  updateNote,
} from "./actions";

export const metadata = { title: "My office" };

type Horizon = "today" | "week" | "quarter";
type Priority = { id: string; title: string; horizon: Horizon; position: number; business_id: string | null; matter_id: string | null; done_at: string | null };
type Note = { id: string; title: string; body: string; pinned: boolean; business_id: string | null; updated_at: string };

const HORIZONS: Array<[Horizon, string]> = [
  ["today", "Today"],
  ["week", "This week"],
  ["quarter", "This quarter"],
];

export default async function OfficePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const today = todayIn(tz);
  const since = daysFromNow(-7).toISOString();

  let cq = office.supabase
    .from("commitments")
    .select(COMMITMENT_COLUMNS)
    .eq("org_id", office.org.id)
    .eq("status", "open")
    .order("due_date", { ascending: true, nullsFirst: false })
    .limit(200);
  if (office.selectedBusiness) cq = cq.eq("business_id", office.selectedBusiness.id);
  const [{ data: priorityRows }, { data: noteRows }, { data: commitmentRows }] = await Promise.all([
    office.supabase
      .from("priorities")
      .select("id, title, horizon, position, business_id, matter_id, done_at")
      .eq("membership_id", office.membership.id)
      .or(`done_at.is.null,done_at.gte.${since}`)
      .order("position")
      .returns<Priority[]>(),
    office.supabase
      .from("office_notes")
      .select("id, title, body, pinned, business_id, updated_at")
      .eq("membership_id", office.membership.id)
      .order("pinned", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(100)
      .returns<Note[]>(),
    cq.returns<CommitmentRow[]>(),
  ]);
  const priorities = priorityRows ?? [];
  const notes = noteRows ?? [];
  const commitments = commitmentRows ?? [];
  const businessName = (id: string | null) => office.businesses.find((b) => b.id === id)?.name ?? null;
  const mine = commitments.filter((c) => c.direction === "mine");
  const theirs = commitments.filter((c) => c.direction === "theirs");

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Executive Office</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">My office</h1>
        <p className="mt-1 text-sm text-muted">Your priorities, your promises and your private notes. Priorities and notes are visible only to you.</p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Priorities" description="What matters most, by horizon. Finished items stay visible for a week." />
        <CardBody className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-3">
            {HORIZONS.map(([h, label]) => {
              const open = priorities.filter((p) => p.horizon === h && !p.done_at);
              const finished = priorities.filter((p) => p.horizon === h && p.done_at);
              return (
                <section key={h}>
                  <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">{label}</h3>
                  {open.length === 0 && finished.length === 0 ? <EmptyState title="Nothing set yet" /> : null}
                  <ol className="space-y-2">
                    {open.map((p, i) => (
                      <li key={p.id} className="rounded-lg border border-line p-3">
                        <div className="flex items-start gap-2">
                          <span className="font-display text-lg font-semibold text-gold-600">{i + 1}</span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm text-ink">{p.title}</p>
                            <p className="mt-1 flex flex-wrap gap-2 text-xs text-muted">
                              {businessName(p.business_id) ? <span>{businessName(p.business_id)}</span> : null}
                              {p.matter_id ? <Link href={`/matters/${p.matter_id}`} className="underline">Open matter</Link> : null}
                            </p>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          <form action={setPriorityDone}>
                            <input type="hidden" name="id" value={p.id} />
                            <input type="hidden" name="done" value="true" />
                            <button className="inline-flex items-center gap-1 rounded-md border border-line px-3 py-2 text-sm sm:px-2 sm:py-1 sm:text-xs hover:bg-navy-50" title="Mark done">
                              <Check size={12} /> Done
                            </button>
                          </form>
                          {i > 0 ? (
                            <form action={movePriority}>
                              <input type="hidden" name="id" value={p.id} />
                              <input type="hidden" name="direction" value="up" />
                              <button className="rounded-md border border-line p-1 hover:bg-navy-50" aria-label="Move up"><ArrowUp size={12} /></button>
                            </form>
                          ) : null}
                          {i < open.length - 1 ? (
                            <form action={movePriority}>
                              <input type="hidden" name="id" value={p.id} />
                              <input type="hidden" name="direction" value="down" />
                              <button className="rounded-md border border-line p-1 hover:bg-navy-50" aria-label="Move down"><ArrowDown size={12} /></button>
                            </form>
                          ) : null}
                          <form action={movePriority} className="flex items-center gap-1">
                            <input type="hidden" name="id" value={p.id} />
                            <select name="horizon" defaultValue={h} aria-label="Move to" className="h-7 rounded-md border border-line bg-white px-1 text-xs">
                              {HORIZONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                            </select>
                            <button className="rounded-md border border-line px-3 py-2 text-sm sm:px-2 sm:py-1 sm:text-xs hover:bg-navy-50">Move</button>
                          </form>
                          <form action={deletePriority}>
                            <input type="hidden" name="id" value={p.id} />
                            <button className="rounded-md p-1 text-muted hover:text-danger" aria-label="Remove"><Trash2 size={12} /></button>
                          </form>
                        </div>
                      </li>
                    ))}
                    {finished.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-2 px-3 text-sm text-muted">
                        <span className="line-through">{p.title}</span>
                        <form action={setPriorityDone}>
                          <input type="hidden" name="id" value={p.id} />
                          <input type="hidden" name="done" value="false" />
                          <button className="rounded-md p-1 hover:text-ink" aria-label="Reopen"><RotateCcw size={12} /></button>
                        </form>
                      </li>
                    ))}
                  </ol>
                </section>
              );
            })}
          </div>
          <form action={addPriority} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_160px_200px_auto] sm:items-end">
            <Field label="New priority" htmlFor="p-title"><Input id="p-title" name="title" required minLength={2} maxLength={300} placeholder="Close the Yaman NDA" /></Field>
            <Field label="Horizon" htmlFor="p-horizon">
              <Select id="p-horizon" name="horizon" defaultValue="today">
                {HORIZONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </Field>
            <Field label="Business" htmlFor="p-business">
              <Select id="p-business" name="business_id" defaultValue={office.selectedBusiness?.id ?? ""}>
                <option value="">Personal</option>
                {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Button type="submit">Add</Button>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Commitments" description="Promises you made and promises made to you. Your Executive Assistant adds the ones it finds in your mail." />
        <CardBody className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <section>
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">You promised</h3>
              <CommitmentList items={mine} today={today} back="/office" onStatus={setCommitmentStatus} businessName={businessName} empty="No open promises of yours" />
            </section>
            <section>
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Promised to you</h3>
              <CommitmentList items={theirs} today={today} back="/office" onStatus={setCommitmentStatus} businessName={businessName} empty="Nobody owes you anything open" />
            </section>
          </div>
          <form action={addCommitment} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-[150px_1fr_180px_150px_auto] lg:items-end">
            <input type="hidden" name="back" value="/office" />
            <Field label="Who promised" htmlFor="c-direction">
              <Select id="c-direction" name="direction" defaultValue="mine">
                <option value="mine">I did</option>
                <option value="theirs">They did</option>
              </Select>
            </Field>
            <Field label="Promise" htmlFor="c-description"><Input id="c-description" name="description" required minLength={2} maxLength={500} placeholder="Send the signed escrow agreement" /></Field>
            <Field label="Person or company" htmlFor="c-counterpart"><Input id="c-counterpart" name="counterpart" maxLength={200} /></Field>
            <Field label="Due" htmlFor="c-due"><Input id="c-due" name="due_date" type="date" /></Field>
            <Button type="submit">Record</Button>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Private notes" description="Only you can read these. Nobody else in the organisation can, owners included." />
        <CardBody className="space-y-4">
          <form action={addNote} className="space-y-3 rounded-lg border border-line p-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
              <Field label="Title" htmlFor="n-title"><Input id="n-title" name="title" required maxLength={200} /></Field>
              <Field label="Business" htmlFor="n-business">
                <Select id="n-business" name="business_id" defaultValue="">
                  <option value="">Personal</option>
                  {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Note" htmlFor="n-body"><Textarea id="n-body" name="body" rows={4} maxLength={20000} /></Field>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="pinned" /> Pin to the top</label>
              <Button type="submit">Save note</Button>
            </div>
          </form>
          {notes.length === 0 ? <EmptyState title="No notes yet">Meeting thoughts, ideas and reminders you want to keep to yourself.</EmptyState> : null}
          <ul className="grid gap-3 md:grid-cols-2">
            {notes.map((n) => (
              <li key={n.id} className="rounded-lg border border-line p-4">
                <details>
                  <summary className="cursor-pointer list-none">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium text-ink">{n.title}</p>
                      <span className="flex shrink-0 items-center gap-2">
                        {n.pinned ? <Pin size={14} className="text-gold-600" aria-label="Pinned" /> : null}
                        {businessName(n.business_id) ? <Badge>{businessName(n.business_id)}</Badge> : null}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-muted">{n.body}</p>
                    <p className="mt-2 text-xs text-muted">Edited {formatDateTime(n.updated_at, tz)} · click to edit</p>
                  </summary>
                  <form action={updateNote} className="mt-3 space-y-3 border-t border-line pt-3">
                    <input type="hidden" name="id" value={n.id} />
                    <Input name="title" defaultValue={n.title} required maxLength={200} aria-label="Title" />
                    <Textarea name="body" defaultValue={n.body} rows={6} maxLength={20000} aria-label="Note" />
                    <div className="flex flex-wrap items-center gap-3">
                      <Select name="business_id" defaultValue={n.business_id ?? ""} aria-label="Business" className="w-48">
                        <option value="">Personal</option>
                        {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </Select>
                      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="pinned" defaultChecked={n.pinned} /> Pinned</label>
                      <Button type="submit" size="sm">Save</Button>
                    </div>
                  </form>
                  <form action={deleteNote} className="mt-2">
                    <input type="hidden" name="id" value={n.id} />
                    <button className="inline-flex items-center gap-1 text-xs text-muted hover:text-danger"><Trash2 size={12} /> Delete note</button>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
