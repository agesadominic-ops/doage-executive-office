import Link from "next/link";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { isMfaFresh, requireOffice } from "@/lib/context";
import { formatDateTime } from "@/lib/utils";
import { addMailAccount, changeMailPassword, removeMailAccount, setMailAccountBusiness, setMailAccountStatus, setSystemSender } from "./actions";

export const metadata = { title: "Mail accounts" };

type Account = {
  id: string;
  label: string | null;
  email_address: string;
  username: string;
  imap_host: string;
  imap_port: number;
  smtp_host: string;
  smtp_port: number;
  status: "active" | "paused" | "error";
  last_synced_at: string | null;
  last_error: string | null;
  owner_membership_id: string;
  business_id: string | null;
  sends_system_mail: boolean;
};

type Outbound = { id: string; kind: string; to_address: string; status: "queued" | "sending" | "sent" | "failed"; attempts: number; last_error: string | null; sent_at: string | null; created_at: string };

const KIND_LABELS: Record<string, string> = {
  invitation: "Invitation", booking_received: "Booking request received", booking_confirmed: "Booking confirmed", booking_declined: "Booking declined",
  booking_cancelled: "Booking cancelled", booking_request_host: "New booking (to host)", booking_cancelled_host: "Guest cancelled (to host)",
};

const STATUS = { active: <Badge tone="good">Syncing</Badge>, paused: <Badge>Paused</Badge>, error: <Badge tone="bad">Needs attention</Badge> };

export default async function MailSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const { data } = await office.supabase
    .from("mail_accounts")
    .select("id, label, email_address, username, imap_host, imap_port, smtp_host, smtp_port, status, last_synced_at, last_error, owner_membership_id, business_id, sends_system_mail")
    .order("created_at")
    .returns<Account[]>();
  const accounts = data ?? [];
  const isAdmin = office.can("org.admin");
  const { data: outbound } = isAdmin
    ? await office.supabase.from("outbound_emails").select("id, kind, to_address, status, attempts, last_error, sent_at, created_at")
        .eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(15).returns<Outbound[]>()
    : { data: [] as Outbound[] };
  const sender = accounts.find((a) => a.sends_system_mail);
  const myAccounts = accounts.filter((a) => a.owner_membership_id === office.membership.id);
  const mfaFresh = isMfaFresh(office, 9);
  const tz = office.profile.timezone;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Mail accounts</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Connect your cPanel mailboxes. Passwords are checked with your mail server, then stored encrypted in Supabase Vault.
          Nobody can read them back, including you. Recent mail syncs automatically every 5 minutes.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Connected mailboxes" />
        <CardBody className="space-y-4">
          {accounts.length === 0 ? <EmptyState title="No mailboxes yet">Add your first one below.</EmptyState> : null}
          {accounts.map((a) => {
            const mine = a.owner_membership_id === office.membership.id;
            return (
              <div key={a.id} className="space-y-3 rounded-lg border border-line p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-ink">{a.label ? `${a.label} · ` : ""}{a.email_address}</p>
                    <p className="text-xs text-muted">
                      In {a.imap_host}:{a.imap_port} · Out {a.smtp_host}:{a.smtp_port} · Last synced{" "}
                      {a.last_synced_at ? formatDateTime(a.last_synced_at, tz) : "not yet"}
                    </p>
                  </div>
                  {STATUS[a.status]}
                </div>
                {a.last_error ? <Notice tone="error">{a.last_error}</Notice> : null}
                {mine ? (
                  <div className="flex flex-wrap items-end gap-3">
                    {mfaFresh ? (
                      <form action={changeMailPassword} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="id" value={a.id} />
                        <Field label="New password" htmlFor={`pw-${a.id}`}>
                          <Input id={`pw-${a.id}`} name="password" type="password" autoComplete="new-password" required />
                        </Field>
                        <Button type="submit" variant="outline">Update password</Button>
                      </form>
                    ) : null}
                    <form action={setMailAccountBusiness} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={a.id} />
                      <Field label="Business" htmlFor={`biz-${a.id}`}>
                        <Select id={`biz-${a.id}`} name="business_id" defaultValue={a.business_id ?? ""}>
                          <option value="">None</option>
                          {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </Select>
                      </Field>
                      <Button type="submit" variant="outline">Save</Button>
                    </form>
                    <form action={setMailAccountStatus}>
                      <input type="hidden" name="id" value={a.id} />
                      <input type="hidden" name="status" value={a.status === "paused" ? "active" : "paused"} />
                      <Button type="submit" variant="ghost">{a.status === "paused" ? "Resume syncing" : "Pause syncing"}</Button>
                    </form>
                    <form action={removeMailAccount}>
                      <input type="hidden" name="id" value={a.id} />
                      <Button type="submit" variant="danger">Remove</Button>
                    </form>
                  </div>
                ) : (
                  <p className="text-xs text-muted">Shared with you. Only its owner can change it.</p>
                )}
              </div>
            );
          })}
        </CardBody>
      </Card>

      {isAdmin ? (
        <Card>
          <CardHeader
            title="Sending mailbox"
            description="Booking confirmations and team invitations are sent from this mailbox, under its address. Nothing else is ever sent automatically."
          />
          <CardBody className="space-y-4">
            <form action={setSystemSender} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1">
                <Field label="Send system email from" htmlFor="account_id" hint={sender ? `Currently ${sender.email_address}.` : "Not chosen yet: emails wait until you choose one."}>
                  <Select id="account_id" name="account_id" defaultValue={sender?.id ?? ""}>
                    <option value="">Do not send system email</option>
                    {myAccounts.map((a) => <option key={a.id} value={a.id}>{a.email_address}</option>)}
                  </Select>
                </Field>
              </div>
              <Button type="submit">Save</Button>
            </form>
            {(outbound ?? []).length ? (
              <div>
                <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Recent system email</h3>
                <ul className="divide-y divide-line text-sm">
                  {(outbound ?? []).map((o) => (
                    <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="min-w-0 flex-1"><span className="text-ink">{KIND_LABELS[o.kind] ?? o.kind}</span> <span className="text-muted">to {o.to_address}</span>
                        {o.last_error && o.status !== "sent" ? <span className="block text-xs text-danger">{o.last_error}</span> : null}</span>
                      <span className="text-xs text-muted">{o.status === "sent" && o.sent_at ? `Sent ${formatDateTime(o.sent_at, tz)}` : o.status === "failed" ? <Badge tone="bad">Failed</Badge> : <Badge tone="warn">Waiting</Badge>}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      {office.can("mail.read") ? (
        <Card>
          <CardHeader title="Add a mailbox" description="For cPanel, the servers are usually mail.yourdomain with ports 993 (incoming) and 465 (outgoing). Leave them blank to use those." />
          <CardBody>
            {mfaFresh ? (
              <form action={addMailAccount} className="grid gap-4 sm:grid-cols-2" autoComplete="off">
                <Field label="Email address" htmlFor="email"><Input id="email" name="email" type="email" required placeholder="dkavugwi@doage.co.ke" /></Field>
                <Field label="Label (optional)" htmlFor="label"><Input id="label" name="label" placeholder="e.g. DOAGE main" maxLength={80} /></Field>
                <Field label="Password" htmlFor="password" hint="Typed here only. It is never shown again.">
                  <Input id="password" name="password" type="password" required autoComplete="new-password" />
                </Field>
                <Field label="Username (optional)" htmlFor="username" hint="Usually the full email address."><Input id="username" name="username" /></Field>
                <Field label="Incoming server (IMAP)" htmlFor="imap_host"><Input id="imap_host" name="imap_host" placeholder="mail.doage.co.ke" /></Field>
                <Field label="Incoming port" htmlFor="imap_port"><Input id="imap_port" name="imap_port" inputMode="numeric" placeholder="993" /></Field>
                <Field label="Outgoing server (SMTP)" htmlFor="smtp_host"><Input id="smtp_host" name="smtp_host" placeholder="mail.doage.co.ke" /></Field>
                <Field label="Outgoing port" htmlFor="smtp_port"><Input id="smtp_port" name="smtp_port" inputMode="numeric" placeholder="465" /></Field>
                <div className="sm:col-span-2"><Button type="submit">Test and connect</Button></div>
              </form>
            ) : (
              <div className="space-y-3 text-sm">
                <p>For your security, confirm your authenticator code before adding a mailbox or changing its password.</p>
                <Link href="/mfa?stepup=1&next=/settings/mail"><Button>Confirm with authenticator</Button></Link>
              </div>
            )}
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
