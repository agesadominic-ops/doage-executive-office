import Link from "next/link";
import { notFound } from "next/navigation";
import { todayIn } from "@doage/core";
import { COMMITMENT_COLUMNS, CommitmentList, type CommitmentRow } from "@/components/office/commitment-list";
import { MATTER_COLUMNS, MatterList, type MatterRow } from "@/components/office/matter-list";
import { RecordForm } from "@/components/portfolio/record-form";
import { RecordTable } from "@/components/portfolio/record-table";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { ENTITIES, ENTITY_KEYS, isEntityKey, labelFor, type EntitySpec } from "@/lib/portfolio";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { listPeople } from "@/lib/people";
import { setMatterStatus } from "../../matters/actions";
import { setCommitmentStatus } from "../../office/actions";
import { LogoForm } from "@/components/office/logo-form";
import { isLogoUrl } from "@/lib/logos";
import { addKpiValue, addRecord, changeState, deleteRecord, removeBusinessLogo, updateBusinessDetails, uploadBusinessLogo } from "./actions";

type Params = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };

export async function generateMetadata({ params }: Params) {
  const { slug } = await params;
  return { title: labelFor(slug) };
}

export default async function BusinessPage({ params, searchParams }: Params) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const office = await requireOffice();
  const business = office.businesses.find((b) => b.slug === slug);
  if (!business) notFound();
  const tabs = ENTITY_KEYS.filter((k) => k !== "financials" || office.has("financials"));
  const tab = query.tab && isEntityKey(query.tab) && tabs.includes(query.tab) ? query.tab : "overview";

  // The edit check runs in the database too; this only decides which controls to show.
  const { data: canEdit } = await office.supabase.rpc("can_edit_business_ui", { p_business: business.id });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-4">
          {isLogoUrl(business.settings?.logo_url) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={business.settings.logo_url} alt="" className="h-14 w-auto max-w-[140px] rounded-md object-contain" />
          ) : null}
          <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Business Portfolio Office</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">{business.name}</h1>
          {business.sector ? <p className="mt-1 text-sm text-muted">{business.sector}</p> : null}
          </div>
        </div>
        {!canEdit ? <Badge tone="gold">Read-only access</Badge> : null}
      </div>

      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <nav className="flex flex-wrap gap-1 border-b border-line" aria-label="Business sections">
        {(["overview", ...tabs] as const).map((t) => (
          <Link
            key={t}
            href={`/businesses/${slug}${t === "overview" ? "" : `?tab=${t}`}`}
            aria-current={tab === t ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === t ? "border-gold-500 font-medium text-navy-900" : "border-transparent text-muted hover:text-ink")}
          >
            {t === "overview" ? "Overview" : ENTITIES[t].plural}
          </Link>
        ))}
      </nav>

      {tab === "overview" ? (
        <>
          <Overview businessId={business.id} focusAreas={business.focus_areas} slug={slug} />
          {canEdit ? (
            <Card>
              <CardHeader title="Business details" description="Change the name shown everywhere, including invitations and emails. The page link stays the same." />
              <CardBody>
                <form action={updateBusinessDetails} className="grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="business" value={business.slug} />
                  <label className="text-sm font-medium text-ink">Name
                    <input name="name" defaultValue={business.name} required minLength={2} maxLength={120} className="mt-1 h-11 w-full rounded-md border border-line bg-white px-3 sm:h-10" />
                  </label>
                  <label className="text-sm font-medium text-ink">Sector
                    <input name="sector" defaultValue={business.sector ?? ""} maxLength={120} className="mt-1 h-11 w-full rounded-md border border-line bg-white px-3 sm:h-10" />
                  </label>
                  <label className="text-sm font-medium text-ink sm:col-span-2">Focus areas <span className="font-normal text-muted">(one per line or separated by commas)</span>
                    <textarea name="focus" defaultValue={business.focus_areas.join("\n")} rows={3} className="mt-1 w-full rounded-md border border-line bg-white px-3 py-2" />
                  </label>
                  <label className="text-sm font-medium text-ink">Status
                    <select name="status" defaultValue={business.status === "paused" ? "paused" : "active"} className="mt-1 h-11 w-full rounded-md border border-line bg-white px-3 sm:h-10">
                      <option value="active">Active</option>
                      <option value="paused">Paused</option>
                    </select>
                  </label>
                  <div className="flex items-end"><Button type="submit">Save details</Button></div>
                </form>
              </CardBody>
            </Card>
          ) : null}
          {canEdit ? (
            <Card>
              <CardHeader title="Logo" description="Shown on this business's page, its booking pages and emails about its projects." />
              <CardBody><LogoForm label={business.name} current={business.settings?.logo_url} upload={uploadBusinessLogo} remove={removeBusinessLogo} hidden={{ business: business.slug }} /></CardBody>
            </Card>
          ) : null}
        </>
      ) : (
        <EntitySection spec={ENTITIES[tab] as EntitySpec} businessId={business.id} slug={slug} canEdit={Boolean(canEdit)} />
      )}
    </div>
  );
}

async function EntitySection({ spec, businessId, slug, canEdit }: { spec: EntitySpec; businessId: string; slug: string; canEdit: boolean }) {
  const office = await requireOffice();
  const { data: rows, error } = await office.supabase
    .from(spec.table)
    .select("*")
    .eq("business_id", businessId)
    .order(spec.orderBy, { ascending: true, nullsFirst: false })
    .limit(500);
  if (error) throw new Error(error.message);

  let kpiValues: Array<{ kpi_id: string; period: string; value: number }> = [];
  if (spec.key === "kpis") {
    const { data } = await office.supabase.from("kpi_values").select("kpi_id, period, value").eq("business_id", businessId).order("period", { ascending: false }).limit(1000);
    kpiValues = data ?? [];
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title={spec.plural} description={`${rows?.length ?? 0} recorded`} />
        <CardBody>
          <RecordTable spec={spec} rows={(rows ?? []) as Array<Record<string, unknown> & { id: string }>} business={slug} canEdit={canEdit} onChangeState={changeState} onDelete={deleteRecord} />
        </CardBody>
      </Card>

      {spec.key === "kpis" && (rows?.length ?? 0) > 0 ? (
        <Card>
          <CardHeader title="Latest KPI values" description="Record a monthly value for each KPI." />
          <CardBody className="space-y-4">
            <ul className="divide-y divide-line">
              {(rows as Array<{ id: string; name: string; unit: string | null; target_value: number | null; direction: string }>).map((k) => {
                const latest = kpiValues.find((v) => v.kpi_id === k.id);
                const onTrack = latest && k.target_value !== null ? (k.direction === "up" ? latest.value >= k.target_value : latest.value <= k.target_value) : null;
                return (
                  <li key={k.id} className="flex items-center justify-between py-2 text-sm">
                    <span>{k.name}</span>
                    <span className="flex items-center gap-2">
                      {latest ? `${latest.value.toLocaleString("en-GB")} ${k.unit ?? ""} (${formatDate(latest.period).replace(/^\d+ /, "")})` : <span className="text-muted">No value yet</span>}
                      {onTrack === null ? null : <Badge tone={onTrack ? "good" : "warn"}>{onTrack ? "On target" : "Below target"}</Badge>}
                    </span>
                  </li>
                );
              })}
            </ul>
            {canEdit ? (
              <form action={addKpiValue} className="grid gap-3 sm:grid-cols-4 sm:items-end">
                <input type="hidden" name="business" value={slug} />
                <Field label="KPI" htmlFor="kpi_id">
                  <Select id="kpi_id" name="kpi_id">
                    {(rows as Array<{ id: string; name: string }>).map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                  </Select>
                </Field>
                <Field label="Month" htmlFor="period"><Input id="period" name="period" type="month" required /></Field>
                <Field label="Value" htmlFor="value"><Input id="value" name="value" type="number" step="any" required /></Field>
                <Button type="submit">Record value</Button>
              </form>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      {canEdit ? (
        <Card>
          <CardHeader title={`Add ${spec.label.toLowerCase()}`} />
          <CardBody>
            <RecordForm spec={spec} business={slug} action={addRecord} />
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

async function Overview({ businessId, focusAreas, slug }: { businessId: string; focusAreas: string[]; slug: string }) {
  const office = await requireOffice();
  const db = office.supabase;
  const [deals, projects, risks, partnerships, contacts, actions, finance, matterRows, commitmentRows, people] = await Promise.all([
    db.from("deals").select("stage, value_amount, currency").eq("business_id", businessId),
    db.from("projects").select("name, status, due_date").eq("business_id", businessId).in("status", ["planned", "active", "at_risk", "on_hold"]).order("due_date", { nullsFirst: false }).limit(5),
    db.from("risks").select("title, likelihood, impact, status").eq("business_id", businessId).neq("status", "closed"),
    db.from("partnerships").select("id", { count: "exact", head: true }).eq("business_id", businessId).in("stage", ["negotiating", "pilot", "active"]),
    db.from("contacts").select("id", { count: "exact", head: true }).eq("business_id", businessId),
    db.from("action_items").select("title, due_date, status, owner_label").eq("business_id", businessId).in("status", ["open", "in_progress", "blocked"]).order("due_date", { nullsFirst: false }).limit(5),
    db.from("financials").select("period, currency, revenue, expenses, cash_balance").eq("business_id", businessId).order("period", { ascending: false }).limit(24)
      .returns<Array<{ period: string; currency: string; revenue: number | null; expenses: number | null; cash_balance: number | null }>>(),
    db.from("matters").select(MATTER_COLUMNS).eq("business_id", businessId).in("status", ["new", "awaiting_my_response", "overdue"])
      .or("triage.is.null,triage.neq.noise").order("last_activity_at", { ascending: false }).limit(6).returns<MatterRow[]>(),
    db.from("commitments").select(COMMITMENT_COLUMNS).eq("business_id", businessId).eq("status", "open").order("due_date", { nullsFirst: false }).limit(6).returns<CommitmentRow[]>(),
    listPeople(office),
  ]);
  const months = finance.data ?? [];
  const latestPeriod = months[0]?.period;
  const latest = months.filter((m) => m.period === latestPeriod);
  const previous = (currency: string) => months.find((m) => m.currency === currency && m.period < (latestPeriod ?? ""));

  const openDeals = (deals.data ?? []).filter((d) => d.stage !== "won" && d.stage !== "lost");
  const pipeline = new Map<string, number>();
  for (const d of openDeals) pipeline.set(d.currency, (pipeline.get(d.currency) ?? 0) + Number(d.value_amount ?? 0));
  const topRisks = (risks.data ?? []).sort((a, b) => b.likelihood * b.impact - a.likelihood * a.impact).slice(0, 3);

  const stats = [
    { label: "Open pipeline", value: pipeline.size === 0 ? "None" : [...pipeline].map(([c, v]) => formatMoney(v, c)).join(" + "), href: "deals" },
    { label: "Open deals", value: String(openDeals.length), href: "deals" },
    { label: "Live partnerships", value: String(partnerships.count ?? 0), href: "partnerships" },
    { label: "Contacts", value: String(contacts.count ?? 0), href: "contacts" },
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <Link key={s.label} href={`/businesses/${slug}?tab=${s.href}`}>
            <Card className="h-full p-4 hover:border-gold-500">
              <p className="text-xs uppercase tracking-wide text-muted">{s.label}</p>
              <p className="mt-1 font-display text-2xl font-semibold text-navy-900">{s.value}</p>
            </Card>
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Replies owed" description="Mail for this business that needs you" action={<Link href="/matters" className="text-xs text-navy-900 underline">All matters</Link>} />
          <CardBody>
            <MatterList
              items={matterRows.data ?? []}
              businessName={() => null}
              personName={(id) => people.find((p) => p.membershipId === id)?.name ?? null}
              people={[]}
              onStatus={setMatterStatus}
              back="/matters"
              compact
              empty="Nothing waiting on you here"
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Open commitments" description="Promises made by and to this business" action={<Link href="/office" className="text-xs text-navy-900 underline">My office</Link>} />
          <CardBody className="py-1">
            <CommitmentList
              items={commitmentRows.data ?? []}
              today={todayIn(office.profile.timezone)}
              back="/office"
              onStatus={setCommitmentStatus}
              businessName={() => null}
              empty="No open commitments"
            />
          </CardBody>
        </Card>
      </div>

      {office.has("financials") ? (<Card>
        <CardHeader
          title="Financials"
          description={latestPeriod ? `Latest month: ${formatDate(latestPeriod).replace(/^\d+ /, "")}` : "Record monthly revenue, expenses and cash to see the trend here."}
          action={<Link href={`/businesses/${slug}?tab=financials`} className="text-xs text-navy-900 underline">All months</Link>}
        />
        <CardBody>
          {latest.length === 0 ? <EmptyState title="No figures yet" /> : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {latest.map((m) => {
                const net = Number(m.revenue ?? 0) - Number(m.expenses ?? 0);
                const prev = previous(m.currency);
                const prevRevenue = prev?.revenue != null ? Number(prev.revenue) : null;
                const change = prevRevenue && m.revenue != null ? Math.round(((Number(m.revenue) - prevRevenue) / prevRevenue) * 100) : null;
                return [
                  { label: `Revenue (${m.currency})`, value: m.revenue == null ? "Not recorded" : formatMoney(Number(m.revenue), m.currency), note: change === null ? null : `${change >= 0 ? "+" : ""}${change}% on the month before` },
                  { label: "Expenses", value: m.expenses == null ? "Not recorded" : formatMoney(Number(m.expenses), m.currency), note: null },
                  { label: "Net", value: formatMoney(net, m.currency), note: net < 0 ? "Loss for the month" : null, bad: net < 0 },
                  { label: "Cash at month end", value: m.cash_balance == null ? "Not recorded" : formatMoney(Number(m.cash_balance), m.currency), note: null, bad: m.cash_balance != null && Number(m.cash_balance) < 0 },
                ].map((s) => (
                  <div key={`${m.currency}-${s.label}`}>
                    <p className="text-xs uppercase tracking-wide text-muted">{s.label}</p>
                    <p className={`mt-1 font-display text-2xl font-semibold ${"bad" in s && s.bad ? "text-danger" : "text-navy-900"}`}>{s.value}</p>
                    {s.note ? <p className="text-xs text-muted">{s.note}</p> : null}
                  </div>
                ));
              })}
            </div>
          )}
        </CardBody>
      </Card>) : null}

      {focusAreas.length > 0 ? (
        <Card>
          <CardHeader title="Focus areas" />
          <CardBody className="flex flex-wrap gap-2">{focusAreas.map((f) => <Badge key={f}>{f}</Badge>)}</CardBody>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title="Active projects" />
          <CardBody>
            {(projects.data ?? []).length === 0 ? <EmptyState title="No active projects" /> : (
              <ul className="space-y-2 text-sm">
                {projects.data!.map((p) => (
                  <li key={p.name} className="flex justify-between gap-2"><span>{p.name}</span><span className="text-muted">{p.due_date ? formatDate(p.due_date) : labelFor(p.status)}</span></li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Top risks" description="Ranked by likelihood × impact" />
          <CardBody>
            {topRisks.length === 0 ? <EmptyState title="No open risks" /> : (
              <ul className="space-y-2 text-sm">
                {topRisks.map((r) => (
                  <li key={r.title} className="flex justify-between gap-2"><span>{r.title}</span><Badge tone={r.likelihood * r.impact >= 15 ? "bad" : r.likelihood * r.impact >= 8 ? "warn" : "neutral"}>{r.likelihood * r.impact}</Badge></li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Open actions" action={<Link href="/agenda" className="text-xs text-navy-900 underline">Agenda</Link>} />
          <CardBody>
            {(actions.data ?? []).length === 0 ? <EmptyState title="No open actions" /> : (
              <ul className="space-y-2 text-sm">
                {actions.data!.map((a) => (
                  <li key={a.title} className="flex justify-between gap-2"><span>{a.title}</span><span className="text-muted">{a.due_date ? formatDate(a.due_date) : "No date"}</span></li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
