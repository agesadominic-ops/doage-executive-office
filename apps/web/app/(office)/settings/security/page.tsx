import Link from "next/link";
import { Badge, Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { requireOffice } from "@/lib/context";
import { formatDateTime } from "@/lib/utils";
import { signOutEverywhere } from "../../../(auth)/login/actions";
import { saveEmailSummaries } from "./actions";

export const metadata = { title: "Security" };

export default async function SecurityPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const office = await requireOffice();
  const { data } = await office.supabase.auth.mfa.listFactors();
  const { data: user } = await office.supabase.auth.getUser();
  const { data: prefs } = await office.supabase.from("profiles").select("briefing_daily, report_weekly").eq("id", user.user?.id ?? "").maybeSingle<{ briefing_daily: boolean; report_weekly: boolean }>();
  const manager = office.can("members.manage");
  const factors = (data?.all ?? []).filter((f) => f.status === "verified");

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Security and email</h1>
      </div>
      {params.error ? <Notice tone="error">{params.error}</Notice> : null}
      {params.notice ? <Notice tone="success">{params.notice}</Notice> : null}
      <Card>
        <CardHeader title="Email summaries" description="Short emails so you know what needs you without opening the app. Nothing is sent on days with nothing to report." />
        <CardBody>
          <form action={saveEmailSummaries} className="space-y-3 text-sm">
            <label className="flex items-start gap-3">
              <input type="checkbox" name="briefing_daily" defaultChecked={prefs?.briefing_daily ?? true} className="mt-0.5 size-4 accent-navy-900" />
              <span><span className="font-medium text-ink">Morning briefing at 7 AM</span><br /><span className="text-muted">Today&apos;s meetings, overdue tasks, targets going off track and what is waiting for you.</span></span>
            </label>
            {manager ? (
              <label className="flex items-start gap-3">
                <input type="checkbox" name="report_weekly" defaultChecked={prefs?.report_weekly ?? true} className="mt-0.5 size-4 accent-navy-900" />
                <span><span className="font-medium text-ink">Team report on Fridays at 5 PM</span><br /><span className="text-muted">Each person&apos;s tasks done, figures entered and what is slipping.</span></span>
              </label>
            ) : <input type="hidden" name="report_weekly" value={prefs?.report_weekly === false ? "" : "on"} />}
            <Button type="submit" size="sm">Save</Button>
          </form>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Two-factor authentication" description="Authenticator app codes protect sign-in and sensitive changes." />
        <CardBody className="space-y-3 text-sm">
          <p>This session: {office.aal === "aal2" ? <Badge tone="good">Verified with authenticator</Badge> : <Badge tone="warn">Password only</Badge>}</p>
          {factors.length === 0 ? (
            <Link href="/mfa?enrol=1&next=/settings/security"><Button>Set up an authenticator app</Button></Link>
          ) : (
            <ul className="space-y-1">
              {factors.map((f) => <li key={f.id}>{f.friendly_name ?? "Authenticator"} · added {formatDateTime(f.created_at, office.profile.timezone)}</li>)}
            </ul>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Sessions" description="Sign out of every browser and device, for example after losing a phone." />
        <CardBody>
          <form action={signOutEverywhere}><Button variant="danger" type="submit">Sign out everywhere</Button></form>
        </CardBody>
      </Card>
    </div>
  );
}
