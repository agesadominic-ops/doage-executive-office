import Link from "next/link";
import { redirect } from "next/navigation";
import { Lock, Clock, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, Notice } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/field";
import { FEATURES, requireOffice } from "@/lib/context";
import { formatDate } from "@/lib/utils";
import { requestAccess } from "./actions";

export const metadata = { title: "Request access" };

export default async function AccessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const feature = FEATURES.find((f) => f.key === query.feature);
  if (!feature) redirect("/today");
  if (office.has(feature.key)) redirect(feature.href);
  const { data: requests } = await office.supabase.from("feature_requests").select("status, created_at, decided_at")
    .eq("membership_id", office.membership.id).eq("feature", feature.key).order("created_at", { ascending: false }).limit(1)
    .returns<{ status: string; created_at: string; decided_at: string | null }[]>();
  const last = requests?.[0];
  const offered = office.offers(feature.key);

  return (
    <div className="mx-auto max-w-xl space-y-6">
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}
      <Card className="overflow-hidden">
        <div className="bg-navy-900 px-6 py-8 text-center text-ivory-50">
          <div className="mx-auto grid size-14 place-items-center rounded-full bg-white/10 text-gold-400"><Lock size={24} /></div>
          <h1 className="mt-4 text-3xl font-semibold">{feature.label}</h1>
          <p className="mx-auto mt-2 max-w-sm text-sm text-ivory-50/80">{feature.blurb}</p>
        </div>
        <CardBody className="space-y-4">
          {!offered ? (
            <p className="text-sm text-muted">This feature isn&apos;t part of your company&apos;s plan yet. Ask the owner of your office about adding it.</p>
          ) : last?.status === "pending" ? (
            <p className="flex items-center gap-2 text-sm text-ink"><Clock size={16} className="text-gold-600" /> You asked for access on {formatDate(last.created_at.slice(0, 10), office.profile.timezone)}. You&apos;ll get an alert when it&apos;s answered.</p>
          ) : (
            <form action={requestAccess} className="space-y-4">
              <input type="hidden" name="feature" value={feature.key} />
              <p className="text-sm text-muted">
                {last?.status === "declined" ? "Your last request was declined. You can ask again if things have changed." : "This is shared only with people the office owner chooses. Ask for access and they'll be notified."}
              </p>
              <Field label="Why do you need it? (optional)" htmlFor="note">
                <Textarea id="note" name="note" rows={2} maxLength={500} placeholder="e.g. To prepare the board paper on new markets" />
              </Field>
              <Button type="submit" variant="accent" className="w-full"><CheckCircle2 size={16} /> Request access</Button>
            </form>
          )}
          <Link href="/today" className="block text-center text-sm text-navy-700 underline">Back to Today</Link>
        </CardBody>
      </Card>
    </div>
  );
}
