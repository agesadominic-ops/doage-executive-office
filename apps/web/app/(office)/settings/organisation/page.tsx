import { Badge, Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { labelFor } from "@/lib/portfolio";
import { LogoForm } from "@/components/office/logo-form";
import { removeOrgLogo, updateOrganisation, updateProfile, uploadOrgLogo } from "./actions";

export const metadata = { title: "Organisation" };

const ZONES = ["Africa/Nairobi", "Africa/Kampala", "Africa/Dar_es_Salaam", "Africa/Kigali", "Africa/Lagos", "Africa/Johannesburg", "Africa/Cairo", "Europe/London", "Europe/Paris", "Asia/Dubai", "America/New_York", "UTC"];

export default async function OrganisationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const [{ data: plan }, { data: entitlements }] = await Promise.all([
    office.supabase.from("plans").select("name, description").eq("id", office.org.plan_id ?? "").maybeSingle(),
    office.supabase.from("plan_entitlements").select("feature_key, enabled, limit_value").eq("plan_id", office.org.plan_id ?? "").order("feature_key"),
  ]);
  const canAdmin = office.can("org.admin");
  const orgZone = office.org.settings.timezone ?? "Africa/Nairobi";

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Organisation</h1>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Your profile" />
        <CardBody>
          <form action={updateProfile} className="grid gap-4 sm:grid-cols-3 sm:items-end">
            <Field label="Full name" htmlFor="full_name"><Input id="full_name" name="full_name" defaultValue={office.profile.fullName} required /></Field>
            <Field label="Your time zone" htmlFor="tz"><Select id="tz" name="timezone" defaultValue={office.profile.timezone}>{ZONES.map((z) => <option key={z}>{z}</option>)}</Select></Field>
            <Button type="submit">Save profile</Button>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={office.org.name} description={canAdmin ? "Organisation details" : "Only admins can change these details."} />
        <CardBody className="space-y-4">
          {canAdmin ? (
            <form action={updateOrganisation} className="grid gap-4 sm:grid-cols-3 sm:items-end">
              <Field label="Name" htmlFor="org-name"><Input id="org-name" name="name" defaultValue={office.org.name} required /></Field>
              <Field label="Default time zone" htmlFor="org-tz"><Select id="org-tz" name="timezone" defaultValue={orgZone}>{ZONES.map((z) => <option key={z}>{z}</option>)}</Select></Field>
              <Button type="submit">Save organisation</Button>
            </form>
          ) : null}
          {canAdmin ? (
            <div className="border-t border-line pt-4">
              <p className="mb-2 text-sm font-medium text-navy-900">Organisation logo</p>
              <LogoForm label="Organisation" current={office.org.branding?.logo_url} upload={uploadOrgLogo} remove={removeOrgLogo} />
              <p className="mt-2 text-xs text-muted">Shown in the menu, on booking pages without a business, and at the top of emails the system sends. Each business can have its own logo on its page.</p>
            </div>
          ) : null}
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-muted">Data region</dt><dd>{office.org.data_region === "unconfirmed" ? <Badge tone="warn">To be confirmed</Badge> : office.org.data_region}</dd></div>
            <div><dt className="text-muted">Two-factor authentication</dt><dd>Required for owners, admins and executives</dd></div>
            <div><dt className="text-muted">Your role</dt><dd>{labelFor(office.membership.role)}</dd></div>
          </dl>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={`Plan: ${plan?.name ?? "None"}`} description={plan?.description ?? undefined} />
        <CardBody>
          <ul className="grid gap-2 text-sm sm:grid-cols-2">
            {(entitlements ?? []).map((e) => (
              <li key={e.feature_key} className="flex justify-between gap-2 border-b border-line/60 py-1">
                <span>{labelFor(e.feature_key.replace(".", " "))}</span>
                <span className="text-muted">{!e.enabled ? "Not included" : e.limit_value === null ? "Unlimited" : `Up to ${e.limit_value}`}</span>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
