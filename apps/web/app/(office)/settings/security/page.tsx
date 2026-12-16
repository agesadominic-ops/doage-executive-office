import Link from "next/link";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { requireOffice } from "@/lib/context";
import { formatDateTime } from "@/lib/utils";
import { signOutEverywhere } from "../../../(auth)/login/actions";

export const metadata = { title: "Security" };

export default async function SecurityPage() {
  const office = await requireOffice();
  const { data } = await office.supabase.auth.mfa.listFactors();
  const factors = (data?.all ?? []).filter((f) => f.status === "verified");

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Security</h1>
      </div>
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
