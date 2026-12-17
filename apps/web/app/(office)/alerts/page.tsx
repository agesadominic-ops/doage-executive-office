import { Bell, Bot, CalendarDays, FolderKanban, Gavel, ListChecks, Mail, Mic } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { PushToggle } from "@/components/office/push-toggle";
import { requireOffice } from "@/lib/context";
import { formatDateTime } from "@/lib/utils";
import { markAllRead, openAlert, setEveryEmail } from "./actions";

export const metadata = { title: "Alerts" };

type Alert = { id: string; kind: string; title: string; body: string | null; url: string; read_at: string | null; created_at: string };

const ICON: Record<string, React.ReactNode> = {
  matter: <Mail size={16} />, mail: <Mail size={16} />, task: <ListChecks size={16} />, issue: <FolderKanban size={16} />,
  booking: <CalendarDays size={16} />, decision: <Gavel size={16} />, agent: <Bot size={16} />, meeting: <Mic size={16} />,
};

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const [{ data }, { data: key }, { data: settings }] = await Promise.all([
    office.supabase.from("notifications").select("id, kind, title, body, url, read_at, created_at")
      .eq("user_id", office.user.id).order("created_at", { ascending: false }).limit(100).returns<Alert[]>(),
    office.supabase.rpc("push_public_key"),
    office.supabase.from("notification_settings").select("every_email").eq("user_id", office.user.id).maybeSingle<{ every_email: boolean }>(),
  ]);
  const alerts = data ?? [];
  const unread = alerts.filter((a) => !a.read_at).length;
  const tz = office.profile.timezone;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Executive Office</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Alerts</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Mail that needs your reply, tasks and issues given to you, bookings, committee views and finished work from your
          AI directors. Switch on notifications to get them on your phone or computer as they happen.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title={unread ? `${unread} unread` : "Your alerts"} action={unread ? (
          <form action={markAllRead}><Button size="sm" variant="outline">Mark all read</Button></form>
        ) : undefined} />
        <CardBody>
          {alerts.length === 0 ? <EmptyState title="Nothing yet">New alerts appear here.</EmptyState> : (
            <ul className="divide-y divide-line">
              {alerts.map((a) => (
                <li key={a.id}>
                  <form action={openAlert}>
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="url" value={a.url} />
                    <button className="flex w-full items-start gap-3 py-3 text-left">
                      <span className={`mt-0.5 ${a.read_at ? "text-muted" : "text-gold-600"}`}>{ICON[a.kind] ?? <Bell size={16} />}</span>
                      <span className="min-w-0 flex-1">
                        <span className={`block text-sm ${a.read_at ? "text-muted" : "font-semibold text-ink"}`}>{a.title}</span>
                        {a.body ? <span className="block truncate text-sm text-muted">{a.body}</span> : null}
                      </span>
                      <span className="shrink-0 text-xs text-muted">{formatDateTime(a.created_at, tz)}</span>
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Notifications on your phone or computer" description="Switch on for each device you use. Works in Chrome, Edge and Firefox, and on iPhone once the app is added to the home screen." />
        <CardBody className="space-y-5">
          <PushToggle publicKey={typeof key === "string" ? key : null} />
          <form action={setEveryEmail} className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="every_email" defaultChecked={settings?.every_email ?? false} className="h-4 w-4" />
              Alert me for every new email, not only mail that needs my reply
            </label>
            <Button size="sm" variant="outline" type="submit">Save</Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
