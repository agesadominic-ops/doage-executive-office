import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { formatDateTime } from "@/lib/utils";
import { addCalendar, removeCalendar, syncCalendars } from "./actions";

export const metadata = { title: "Calendars" };

type Feed = { id: string; label: string; host: string; last_synced_at: string | null; last_attempt_at: string | null; last_error: string | null; busy_count: number | null; created_at: string };

const HOW = [
  { name: "Google Calendar", steps: "On a computer, open Google Calendar, then Settings. Under “Settings for my calendars”, choose the calendar and scroll to “Integrate calendar”. Copy “Secret address in iCal format”." },
  { name: "Outlook / Microsoft 365", steps: "In Outlook on the web, open Settings, then Calendar, then Shared calendars. Under “Publish a calendar”, choose the calendar and “Can view when I'm busy”, select Publish, then copy the ICS link." },
  { name: "Other calendars (Apple iCloud, Zoho, cPanel)", steps: "Look for a share or publish option that gives a link ending in .ics, or starting with webcal://. Calendars that ask for your password to read (such as cPanel's CalDAV calendar) are not supported yet: add those busy times on the Booking page instead." },
];

export default async function CalendarsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const { data } = await office.supabase
    .from("calendar_feeds")
    .select("id, label, host, last_synced_at, last_attempt_at, last_error, busy_count, created_at")
    .eq("org_id", office.org.id)
    .eq("membership_id", office.membership.id)
    .order("created_at")
    .returns<Feed[]>();
  const feeds = data ?? [];
  const tz = office.profile.timezone;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Calendars</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Connect your calendars so your booking pages never offer a time you are already busy. Every 15 minutes the app
          reads when you are busy, and nothing else: titles, places and attendees are not stored. Confirmed bookings are
          emailed to you with a file that adds them to your calendar.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Your calendars" action={feeds.length ? (
          <form action={syncCalendars}><Button size="sm" variant="outline">Read now</Button></form>
        ) : undefined} />
        <CardBody>
          {feeds.length === 0 ? (
            <EmptyState title="No calendars connected">Add one below. You can connect up to six.</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {feeds.map((f) => (
                <li key={f.id} className="flex flex-wrap items-start justify-between gap-3 py-3.5">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-ink">{f.label} <span className="font-normal text-muted">· {f.host}</span></p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      {f.last_error ? <Badge tone="bad">Problem</Badge> : f.last_synced_at ? <Badge tone="good">Working</Badge> : <Badge tone="gold">Waiting for first read</Badge>}
                      {f.last_synced_at ? <span>Last read {formatDateTime(f.last_synced_at, tz)} · {f.busy_count ?? 0} busy period{f.busy_count === 1 ? "" : "s"} in the next six months</span> : null}
                    </div>
                    {f.last_error ? <p className="text-sm text-danger">{f.last_error}</p> : null}
                  </div>
                  <form action={removeCalendar}>
                    <input type="hidden" name="id" value={f.id} />
                    <Button size="sm" variant="ghost">Remove</Button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Add a calendar" description="Paste the calendar's private address. Treat it like a password: anyone with it can see when you are busy." />
        <CardBody>
          <form action={addCalendar} className="grid gap-4 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
            <Field label="Name" htmlFor="cal-label"><Input id="cal-label" name="label" maxLength={80} placeholder="e.g. Work" /></Field>
            <Field label="Private address" htmlFor="cal-url"><Input id="cal-url" name="url" required placeholder="https://… or webcal://…" autoComplete="off" spellCheck={false} /></Field>
            <Button type="submit">Add</Button>
          </form>
          <div className="mt-6 space-y-3 border-t border-line pt-5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Where to find the private address</p>
            {HOW.map((h) => (
              <details key={h.name} className="text-sm">
                <summary className="cursor-pointer text-navy-700">{h.name}</summary>
                <p className="mt-1.5 text-ink">{h.steps}</p>
              </details>
            ))}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
