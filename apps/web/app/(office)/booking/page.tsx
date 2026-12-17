import Link from "next/link";
import { CalendarClock, CalendarPlus, ExternalLink, Trash2 } from "lucide-react";
import { slugify } from "@doage/core";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { COMMON_TIMEZONES, WEEKDAYS, formatWhen, zoneLabel } from "@/lib/booking";
import { requireOffice } from "@/lib/context";
import {
  addAvailability,
  addBlock,
  addMeetingType,
  createBookingPage,
  decideBooking,
  deleteAvailability,
  deleteBlock,
  deleteMeetingType,
  toggleMeetingType,
  updateBookingPage,
} from "./actions";

export const metadata = { title: "Executive Booking" };

type Page = { id: string; slug: string; title: string; intro: string | null; timezone: string; active: boolean; business_id: string | null };
type MeetingType = { id: string; name: string; description: string | null; duration_min: number; buffer_after_min: number; min_notice_hours: number; max_per_day: number | null; requires_approval: boolean; location: string; active: boolean };
type Rule = { id: string; weekday: number; start_time: string; end_time: string };
type Block = { id: string; starts_at: string; ends_at: string; note: string | null };
type Booking = { id: string; meeting_name: string; guest_name: string; guest_email: string; guest_note: string | null; starts_at: string; status: string };

export default async function BookingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const { data: pageRows } = await office.supabase.from("booking_pages").select("id, slug, title, intro, timezone, active, business_id").eq("org_id", office.org.id).order("created_at").returns<Page[]>();
  const pages = pageRows ?? [];
  const page = pages.find((p) => p.id === query.page) ?? pages[0] ?? null;

  const [types, rules, blocks, bookings] = page
    ? await Promise.all([
        office.supabase.from("meeting_types").select("id, name, description, duration_min, buffer_after_min, min_notice_hours, max_per_day, requires_approval, location, active").eq("page_id", page.id).order("position").order("name").returns<MeetingType[]>(),
        office.supabase.from("availability_rules").select("id, weekday, start_time, end_time").eq("page_id", page.id).order("weekday").order("start_time").returns<Rule[]>(),
        office.supabase.from("booking_blocks").select("id, starts_at, ends_at, note").eq("page_id", page.id).gte("ends_at", new Date().toISOString()).order("starts_at").returns<Block[]>(),
        office.supabase.from("bookings").select("id, meeting_name, guest_name, guest_email, guest_note, starts_at, status").eq("page_id", page.id).in("status", ["pending", "confirmed"]).gte("starts_at", new Date().toISOString()).order("starts_at").limit(100).returns<Booking[]>(),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];
  const tz = page?.timezone ?? "Africa/Nairobi";
  const pending = (bookings.data ?? []).filter((b) => b.status === "pending");
  const confirmed = (bookings.data ?? []).filter((b) => b.status === "confirmed");
  const hidden = (id: string) => <input type="hidden" name="page_id" value={id} />;
  const suggestedSlug = slugify(office.profile.fullName.split(" ")[0] ?? "meet");

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Executive Booking</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Booking pages</h1>
        <p className="mt-1 text-sm text-muted">Let people request a meeting at times you choose. Requests wait for your confirmation unless you say otherwise.</p>
        <Link href="/booking/schedule" className={`mt-3 ${buttonVariants()}`}>
          <CalendarPlus size={16} /> Schedule a meeting
        </Link>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}
      <Notice>
        Guests get emails when they book and when you confirm, decline or cancel, sent from the mailbox chosen under Mail accounts. Times when your <Link href="/settings/calendars" className="underline">connected calendars</Link> show you busy are never offered. You can also add busy times below.
      </Notice>

      {pages.length > 1 ? (
        <nav className="flex flex-wrap gap-2" aria-label="Booking pages">
          {pages.map((p) => (
            <Link key={p.id} href={`/booking?page=${p.id}`} className={`rounded-full border px-3 py-1 text-sm ${p.id === page?.id ? "border-gold-500 bg-gold-100" : "border-line"}`}>{p.title}</Link>
          ))}
        </nav>
      ) : null}

      {page ? (
        <>
          <Card>
            <CardHeader
              title={`Requests waiting for you (${pending.length})`}
              description={`Times in ${tz.replace("_", " ")} (${zoneLabel(tz)})`}
              action={<a href={`/book/${page.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-navy-900 underline">Open public page <ExternalLink size={12} /></a>}
            />
            <CardBody>
              {pending.length === 0 ? <EmptyState title="No requests waiting" /> : (
                <ul className="divide-y divide-line">
                  {pending.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                      <div>
                        <p className="font-medium text-ink">{formatWhen(b.starts_at, tz)} · {b.meeting_name}</p>
                        <p className="text-sm text-muted">{b.guest_name} · <a className="underline" href={`mailto:${b.guest_email}`}>{b.guest_email}</a></p>
                        {b.guest_note ? <p className="mt-1 whitespace-pre-line text-sm">{b.guest_note}</p> : null}
                      </div>
                      <div className="flex gap-2">
                        {(["confirmed", "declined"] as const).map((s) => (
                          <form key={s} action={decideBooking}>
                            {hidden(page.id)}
                            <input type="hidden" name="id" value={b.id} />
                            <input type="hidden" name="status" value={s} />
                            <Button type="submit" size="sm" variant={s === "confirmed" ? "primary" : "outline"}>{s === "confirmed" ? "Confirm" : "Decline"}</Button>
                          </form>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Upcoming confirmed meetings" />
            <CardBody>
              {confirmed.length === 0 ? <EmptyState title="Nothing booked yet" /> : (
                <ul className="divide-y divide-line">
                  {confirmed.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                      <span><CalendarClock size={14} className="mr-1 inline text-gold-600" />{formatWhen(b.starts_at, tz)} · {b.meeting_name} with {b.guest_name} ({b.guest_email})</span>
                      <form action={decideBooking}>
                        {hidden(page.id)}
                        <input type="hidden" name="id" value={b.id} />
                        <input type="hidden" name="status" value="cancelled" />
                        <button className="text-xs text-muted hover:text-danger">Cancel</button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Meeting types" description="What guests can book" />
              <CardBody className="space-y-4">
                {(types.data ?? []).length === 0 ? <EmptyState title="No meeting types" /> : (
                  <ul className="divide-y divide-line">
                    {(types.data ?? []).map((t) => (
                      <li key={t.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                        <div>
                          <p className="font-medium text-ink">{t.name} {t.active ? null : <Badge>Off</Badge>}</p>
                          <p className="text-muted">
                            {t.duration_min} min · {t.buffer_after_min} min gap after · at least {t.min_notice_hours} h notice
                            {t.max_per_day ? ` · up to ${t.max_per_day} a day` : ""} · {t.requires_approval ? "you confirm each request" : "booked instantly"}
                          </p>
                          <p className="text-muted">{t.location}</p>
                        </div>
                        <div className="flex items-center gap-1">
                          <form action={toggleMeetingType}>
                            {hidden(page.id)}
                            <input type="hidden" name="id" value={t.id} />
                            <input type="hidden" name="active" value={t.active ? "false" : "true"} />
                            <button className="rounded-md border border-line px-3 py-2 text-sm sm:px-2 sm:py-1 sm:text-xs hover:bg-navy-50">{t.active ? "Turn off" : "Turn on"}</button>
                          </form>
                          <form action={deleteMeetingType}>
                            {hidden(page.id)}
                            <input type="hidden" name="id" value={t.id} />
                            <button className="rounded-md p-1 text-muted hover:text-danger" aria-label={`Remove ${t.name}`}><Trash2 size={14} /></button>
                          </form>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <form action={addMeetingType} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
                  {hidden(page.id)}
                  <Field label="Name" htmlFor="mt-name"><Input id="mt-name" name="name" required minLength={2} maxLength={120} placeholder="Partnership discussion" /></Field>
                  <Field label="Length (minutes)" htmlFor="mt-dur"><Input id="mt-dur" name="duration_min" type="number" min={10} max={480} defaultValue={30} /></Field>
                  <Field label="Gap after (minutes)" htmlFor="mt-buf"><Input id="mt-buf" name="buffer_after_min" type="number" min={0} max={120} defaultValue={10} /></Field>
                  <Field label="Notice needed (hours)" htmlFor="mt-notice"><Input id="mt-notice" name="min_notice_hours" type="number" min={0} max={720} defaultValue={12} /></Field>
                  <Field label="Most per day" htmlFor="mt-max" hint="Leave blank for no limit."><Input id="mt-max" name="max_per_day" type="number" min={1} max={50} /></Field>
                  <Field label="Where" htmlFor="mt-loc"><Input id="mt-loc" name="location" maxLength={300} placeholder="Video call; the link is sent when the meeting is confirmed" /></Field>
                  <div className="sm:col-span-2"><Field label="What it is for" htmlFor="mt-desc"><Textarea id="mt-desc" name="description" rows={2} maxLength={1000} /></Field></div>
                  <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="requires_approval" defaultChecked /> I confirm each request myself</label>
                  <div className="sm:col-span-2"><Button type="submit">Add meeting type</Button></div>
                </form>
              </CardBody>
            </Card>

            <div className="space-y-6">
              <Card>
                <CardHeader title="Weekly hours" description={`When guests can book, in ${tz.replace("_", " ")} time`} />
                <CardBody className="space-y-4">
                  {(rules.data ?? []).length === 0 ? <EmptyState title="No hours set, so no times are offered" /> : (
                    <ul className="space-y-1 text-sm">
                      {(rules.data ?? []).map((r) => (
                        <li key={r.id} className="flex items-center justify-between">
                          <span>{WEEKDAYS[r.weekday - 1]} {r.start_time.slice(0, 5)} to {r.end_time.slice(0, 5)}</span>
                          <form action={deleteAvailability}>
                            {hidden(page.id)}
                            <input type="hidden" name="id" value={r.id} />
                            <button className="rounded-md p-1 text-muted hover:text-danger" aria-label="Remove"><Trash2 size={12} /></button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form action={addAvailability} className="grid grid-cols-[1fr_110px_110px_auto] items-end gap-2 border-t border-line pt-4">
                    {hidden(page.id)}
                    <Field label="Day" htmlFor="av-day"><Select id="av-day" name="weekday">{WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</Select></Field>
                    <Field label="From" htmlFor="av-from"><Input id="av-from" name="start_time" type="time" defaultValue="09:00" required /></Field>
                    <Field label="To" htmlFor="av-to"><Input id="av-to" name="end_time" type="time" defaultValue="17:00" required /></Field>
                    <Button type="submit" variant="outline">Add</Button>
                  </form>
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Busy times" description="Block out travel, other meetings or days off" />
                <CardBody className="space-y-4">
                  {(blocks.data ?? []).length === 0 ? <p className="text-sm text-muted">No busy times ahead.</p> : (
                    <ul className="space-y-1 text-sm">
                      {(blocks.data ?? []).map((k) => (
                        <li key={k.id} className="flex items-center justify-between gap-2">
                          <span>{formatWhen(k.starts_at, tz)} to {formatWhen(k.ends_at, tz)}{k.note ? ` · ${k.note}` : ""}</span>
                          <form action={deleteBlock}>
                            {hidden(page.id)}
                            <input type="hidden" name="id" value={k.id} />
                            <button className="rounded-md p-1 text-muted hover:text-danger" aria-label="Remove"><Trash2 size={12} /></button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                  <BlockForm pageId={page.id} timeZone={tz} />
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Page settings" description={`Public link: /book/${page.slug}`} />
                <CardBody>
                  <form action={updateBookingPage} className="space-y-3">
                    {hidden(page.id)}
                    <Field label="Title" htmlFor="pg-title"><Input id="pg-title" name="title" defaultValue={page.title} required minLength={2} maxLength={120} /></Field>
                    <Field label="Introduction" htmlFor="pg-intro"><Textarea id="pg-intro" name="intro" defaultValue={page.intro ?? ""} rows={3} maxLength={2000} /></Field>
                    <Field label="Time zone" htmlFor="pg-tz">
                      <Select id="pg-tz" name="timezone" defaultValue={page.timezone}>
                        {[...new Set([page.timezone, ...COMMON_TIMEZONES])].map((z) => <option key={z} value={z}>{z.replace("_", " ")}</option>)}
                      </Select>
                    </Field>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={page.active} /> Taking bookings</label>
                    <Button type="submit" variant="outline">Save</Button>
                  </form>
                </CardBody>
              </Card>
            </div>
          </div>
        </>
      ) : null}

      <Card>
        <CardHeader title={pages.length ? "Add another booking page" : "Create your booking page"} description="One for you personally, or one per business. It starts with weekday hours and a 30-minute meeting." />
        <CardBody>
          <form action={createBookingPage} className="grid gap-3 sm:grid-cols-2">
            <Field label="Title" htmlFor="new-title"><Input id="new-title" name="title" required minLength={2} maxLength={120} defaultValue={pages.length ? "" : `Meet ${office.profile.fullName}`} /></Field>
            <Field label="Link" htmlFor="new-slug" hint="Lowercase letters, numbers and dashes, such as dominic or devicera-sales."><Input id="new-slug" name="slug" required pattern="[a-z0-9][a-z0-9-]{1,58}[a-z0-9]" defaultValue={pages.length ? "" : suggestedSlug} /></Field>
            <Field label="Business" htmlFor="new-biz">
              <Select id="new-biz" name="business_id" defaultValue="">
                <option value="">Personal</option>
                {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Time zone" htmlFor="new-tz"><Select id="new-tz" name="timezone" defaultValue="Africa/Nairobi">{COMMON_TIMEZONES.map((z) => <option key={z} value={z}>{z.replace("_", " ")}</option>)}</Select></Field>
            <div className="sm:col-span-2"><Field label="Introduction" htmlFor="new-intro"><Textarea id="new-intro" name="intro" rows={2} maxLength={2000} /></Field></div>
            <div className="sm:col-span-2"><Button type="submit">Create page</Button></div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}

/** Busy time entry in the page's time zone; the server converts it to exact instants. */
function BlockForm({ pageId, timeZone }: { pageId: string; timeZone: string }) {
  return (
    <form action={addBlock} className="grid gap-2 border-t border-line pt-4 sm:grid-cols-2">
      <input type="hidden" name="page_id" value={pageId} />
      <input type="hidden" name="timezone" value={timeZone} />
      <Field label="From" htmlFor="bk-from"><Input id="bk-from" name="from" type="datetime-local" required /></Field>
      <Field label="To" htmlFor="bk-to"><Input id="bk-to" name="to" type="datetime-local" required /></Field>
      <div className="sm:col-span-2"><Field label="Note" htmlFor="bk-note"><Input id="bk-note" name="note" maxLength={300} placeholder="Board meeting" /></Field></div>
      <div className="sm:col-span-2"><Button type="submit" variant="outline">Add busy time</Button></div>
    </form>
  );
}
