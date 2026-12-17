import Link from "next/link";
import { isLogoUrl } from "@/lib/logos";
import { notFound } from "next/navigation";
import { Clock, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, Notice } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/field";
import { addDays, formatDay, formatTime, formatWhen, groupByDay, zoneLabel } from "@/lib/booking";
import { createClient } from "@/lib/supabase/server";
import { bookMeeting } from "../actions";

type PublicPage = {
  title: string; intro: string | null; timezone: string; slug: string; business: string | null; organisation?: string; logo_url?: string | null;
  types: Array<{ id: string; name: string; description: string | null; duration_min: number; location: string; requires_approval: boolean }>;
};

type Params = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | undefined>> };

async function load(slug: string) {
  if (!/^[a-z0-9-]{3,60}$/i.test(slug)) return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc("booking_page_public", { p_slug: slug });
  return { supabase, page: data as PublicPage | null };
}

export async function generateMetadata({ params }: Params) {
  const { slug } = await params;
  const loaded = await load(slug);
  return { title: loaded?.page?.title ?? "Book a meeting" };
}

export default async function PublicBookingPage({ params, searchParams }: Params) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const loaded = await load(slug);
  if (!loaded?.page) notFound();
  const { page, supabase } = loaded;
  const tz = page.timezone;
  const type = page.types.find((t) => t.id === query.type) ?? (page.types.length === 1 ? page.types[0] : undefined);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const from = query.from && /^\d{4}-\d{2}-\d{2}$/.test(query.from) && query.from >= today ? query.from : today;
  const base = `/book/${page.slug}`;

  let slots: string[] = [];
  if (type) {
    const { data } = await supabase.rpc("booking_slots", { p_type: type.id, p_from: from, p_days: 7 });
    slots = ((data ?? []) as Array<{ starts_at: string }>).map((r) => new Date(r.starts_at).toISOString());
  }
  const start = query.start && slots.includes(new Date(query.start).toISOString()) ? new Date(query.start).toISOString() : null;

  return (
    <div className="space-y-6">
      <div className="text-center">
        {page.logo_url && isLogoUrl(page.logo_url) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={page.logo_url} alt={page.business ?? page.organisation ?? "Logo"} className="mx-auto mb-4 max-h-16 w-auto max-w-[220px] object-contain" />
        ) : null}
        {page.business ? <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">{page.business}</p> : null}
        <h1 className="text-3xl font-semibold text-navy-900">{page.title}</h1>
        {page.intro ? <p className="mx-auto mt-2 max-w-lg whitespace-pre-line text-sm text-muted">{page.intro}</p> : null}
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}

      {!type ? (
        page.types.length === 0 ? <Notice>No meetings can be booked here at the moment.</Notice> : (
          <div className="space-y-3">
            <p className="text-sm font-medium text-ink">Choose a meeting</p>
            {page.types.map((t) => (
              <Link key={t.id} href={`${base}?type=${t.id}`} className="block">
                <Card className="p-4 transition-colors hover:border-gold-500">
                  <p className="font-medium text-navy-900">{t.name}</p>
                  {t.description ? <p className="mt-1 text-sm text-muted">{t.description}</p> : null}
                  <p className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
                    <span className="inline-flex items-center gap-1"><Clock size={12} /> {t.duration_min} minutes</span>
                    <span className="inline-flex items-center gap-1"><MapPin size={12} /> {t.location}</span>
                  </p>
                </Card>
              </Link>
            ))}
          </div>
        )
      ) : (
        <Card>
          <CardBody className="space-y-5">
            <div>
              {page.types.length > 1 ? <Link href={base} className="text-xs text-navy-900 underline">All meeting types</Link> : null}
              <p className="mt-1 text-lg font-semibold text-navy-900">{type.name}</p>
              <p className="flex flex-wrap gap-4 text-xs text-muted">
                <span className="inline-flex items-center gap-1"><Clock size={12} /> {type.duration_min} minutes</span>
                <span className="inline-flex items-center gap-1"><MapPin size={12} /> {type.location}</span>
              </p>
            </div>

            {start ? (
              <form action={bookMeeting} className="space-y-3">
                <p className="rounded-lg bg-navy-50 px-3 py-2 text-sm text-navy-900">
                  {formatWhen(start, tz)} ({zoneLabel(tz, new Date(start))}) · <Link href={`${base}?type=${type.id}&from=${from}`} className="underline">change</Link>
                </p>
                <input type="hidden" name="slug" value={page.slug} />
                <input type="hidden" name="type" value={type.id} />
                <input type="hidden" name="start" value={start} />
                <div className="hidden" aria-hidden="true"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
                <Field label="Your name" htmlFor="name"><Input id="name" name="name" required minLength={2} maxLength={120} autoComplete="name" /></Field>
                <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" required maxLength={254} autoComplete="email" /></Field>
                <Field label="What would you like to discuss?" htmlFor="note"><Textarea id="note" name="note" rows={3} maxLength={2000} /></Field>
                <p className="text-xs text-muted">
                  Your name, email and note are used only to arrange this meeting.{" "}
                  {type.requires_approval ? "This is a request; the office will confirm it with you by email." : "The time is reserved for you as soon as you submit."}
                </p>
                <Button type="submit" className="w-full">{type.requires_approval ? "Request this time" : "Book this time"}</Button>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-sm">
                  {from > today ? <Link href={`${base}?type=${type.id}&from=${addDays(from, -7)}`} className="underline">Earlier</Link> : <span />}
                  <span className="text-muted">Times in {tz.replace("_", " ")} ({zoneLabel(tz)})</span>
                  <Link href={`${base}?type=${type.id}&from=${addDays(from, 7)}`} className="underline">Later</Link>
                </div>
                {slots.length === 0 ? <Notice>No open times this week. Try later dates.</Notice> : (
                  groupByDay(slots, tz).map((g) => (
                    <div key={g.day}>
                      <p className="mb-2 text-sm font-medium text-ink">{formatDay(g.times[0]!, tz)}</p>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {g.times.map((s) => (
                          <Link key={s} href={`${base}?type=${type.id}&from=${from}&start=${encodeURIComponent(s)}`}
                            className="rounded-lg border border-line bg-white px-2 py-2.5 text-center text-sm font-medium text-navy-900 hover:border-gold-500 hover:bg-gold-100">
                            {formatTime(s, tz)}
                          </Link>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
