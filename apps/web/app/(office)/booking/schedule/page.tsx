import Link from "next/link";
import { ArrowLeft, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { nextQuarterHour } from "@/lib/schedule";
import { cancelScheduledMeeting, scheduleMeeting } from "./actions";

export const metadata = { title: "Schedule a meeting" };

type Invite = {
  id: string; title: string; starts_at: string; ends_at: string; location: string | null; guests: { name: string | null; email: string }[]; business_id: string | null;
  send_via: "email" | "google" | "microsoft"; online_link: string | null; push_state: string; push_error: string | null;
};

const LENGTHS = [15, 30, 45, 60, 90, 120];
const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const until = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" });

export default async function SchedulePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const allowed = office.can("agenda.manage");
  const { data } = await office.supabase
    .from("meeting_invites")
    .select("id, title, starts_at, ends_at, location, guests, business_id, send_via, online_link, push_state, push_error")
    .eq("org_id", office.org.id)
    .eq("status", "scheduled")
    .gte("ends_at", new Date().toISOString())
    .order("starts_at")
    .limit(50)
    .returns<Invite[]>();
  const upcoming = data ?? [];
  const { count: senders } = await office.supabase.from("mail_accounts").select("id", { count: "exact", head: true })
    .eq("org_id", office.org.id).eq("sends_system_mail", true);
  const businessName = new Map(office.businesses.map((b) => [b.id, b.name]));
  const { data: connected } = await office.supabase.from("calendar_feeds").select("provider")
    .eq("org_id", office.org.id).eq("membership_id", office.membership.id).eq("active", true).in("provider", ["google", "microsoft"])
    .returns<{ provider: "google" | "microsoft" }[]>();
  const providers = [...new Set((connected ?? []).map((c) => c.provider))];

  return (
    <div className="space-y-6">
      <div>
        <Link href="/booking" className="inline-flex items-center gap-1 text-xs text-muted hover:text-navy-900"><ArrowLeft size={12} /> Booking</Link>
        <h1 className="mt-1 text-3xl sm:text-4xl font-semibold text-navy-900">Schedule a meeting</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Invite anyone, now or later. Send the invite from your own Google or Outlook calendar (with a Meet or Teams
          link), or by email with a calendar file they can accept, from the mailbox chosen under Mail accounts. Times are
          in Nairobi time.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      {!senders && !providers.length ? (
        <Notice tone="error">
          No sending mailbox is chosen yet, so invites will wait and not go out. Choose one under{" "}
          <Link href="/settings/mail" className="underline">Settings, Mail accounts</Link>, then invites already waiting are sent within a few minutes.
        </Notice>
      ) : null}

      {allowed ? (
        <Card>
          <CardHeader title="New meeting" description="The time starts at the next quarter hour, so you can send it straight away." />
          <CardBody>
            <form action={scheduleMeeting} className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Field label="Title" htmlFor="title">
                  <Input id="title" name="title" required minLength={2} maxLength={200} placeholder="Quick call about the Prova contract" />
                </Field>
              </div>
              <Field label="Date and time" htmlFor="starts_at">
                <Input id="starts_at" name="starts_at" type="datetime-local" required step={300} defaultValue={nextQuarterHour()} />
              </Field>
              <Field label="Length" htmlFor="minutes">
                <Select id="minutes" name="minutes" defaultValue="30">
                  {LENGTHS.map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`}</option>)}
                </Select>
              </Field>
              <div className="sm:col-span-2">
                <Field label="People to invite" htmlFor="guests" hint="One per line or separated by commas, for example: Jane Doe <jane@example.com>. Up to 20.">
                  <Textarea id="guests" name="guests" required rows={3} placeholder={"jane@example.com\nPeter Otieno <peter@example.co.ke>"} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Send the invite" htmlFor="send_via" hint={providers.length ? "Leave “Where” empty to get a video link automatically." : undefined}>
                  <Select id="send_via" name="send_via" defaultValue={providers[0] ?? "email"}>
                    {providers.includes("google") ? <option value="google">From my Google Calendar (adds a Google Meet link)</option> : null}
                    {providers.includes("microsoft") ? <option value="microsoft">From my Outlook calendar (adds a Teams link)</option> : null}
                    <option value="email">By email, with a calendar file</option>
                  </Select>
                </Field>
                {!providers.length ? (
                  <p className="mt-1.5 text-xs text-muted">
                    Want a Google Meet or Teams link added for you? <Link href="/settings/calendars" className="underline">Connect your Google or Outlook calendar</Link>.
                  </p>
                ) : null}
              </div>
              <Field label="Where" htmlFor="location" hint="An office address, a phone number or a meeting link. Leave empty for a Meet or Teams link.">
                <Input id="location" name="location" maxLength={500} placeholder="https://meet.google.com/..." />
              </Field>
              <Field label="Business (optional)" htmlFor="business_id">
                <Select id="business_id" name="business_id" defaultValue={office.selectedBusiness?.id ?? ""}>
                  <option value="">None</option>
                  {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
              <div className="sm:col-span-2">
                <Field label="Agenda (optional)" htmlFor="agenda" hint="Included in the invite.">
                  <Textarea id="agenda" name="agenda" rows={3} maxLength={4000} />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" name="anyway" value="1" className="h-4 w-4" />
                Schedule anyway if it clashes with something in my diary
              </label>
              <div className="sm:col-span-2">
                <Button type="submit"><Send size={16} className="mr-2" /> Send invite</Button>
              </div>
            </form>
          </CardBody>
        </Card>
      ) : (
        <Notice tone="error">Your role cannot schedule meetings. Ask the owner for the agenda permission.</Notice>
      )}

      <Card>
        <CardHeader title={`Upcoming meetings you scheduled (${upcoming.length})`} />
        <CardBody>
          {upcoming.length ? (
            <ul className="divide-y divide-line">
              {upcoming.map((m) => (
                <li key={m.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium text-navy-900">{m.title}</p>
                    <p className="text-sm text-muted">{when.format(new Date(m.starts_at))} to {until.format(new Date(m.ends_at))}{m.location ? ` · ${m.location}` : ""}</p>
                    <p className="truncate text-xs text-muted">With {m.guests.map((g) => g.name ?? g.email).join(", ")}</p>
                    {m.online_link ? <a href={m.online_link} target="_blank" rel="noreferrer" className="text-xs text-navy-700 underline">Join link</a> : null}
                    {m.push_state === "pending" ? <p className="text-xs text-muted">Sending through your {m.send_via === "google" ? "Google Calendar" : "Outlook"}…</p> : null}
                    {m.push_state === "failed" ? <p className="text-xs text-danger">Your calendar did not send it ({m.push_error}), so it went by email instead.</p> : null}
                    {m.business_id && businessName.get(m.business_id) ? <Badge tone="gold">{businessName.get(m.business_id)}</Badge> : null}
                  </div>
                  <form action={cancelScheduledMeeting}>
                    <input type="hidden" name="id" value={m.id} />
                    <Button type="submit" variant="outline" size="sm"><X size={14} className="mr-1" /> Cancel and tell everyone</Button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing scheduled">Meetings you set up here appear in this list until they end.</EmptyState>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
