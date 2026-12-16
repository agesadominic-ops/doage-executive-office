import Link from "next/link";
import { CalendarCheck, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, Notice } from "@/components/ui/card";
import { formatWhen, zoneLabel } from "@/lib/booking";
import { createClient } from "@/lib/supabase/server";
import { cancelMeeting } from "../../actions";

export const metadata = { title: "Your meeting" };

type Booking = { id: string; meeting: string; guest_name: string; starts_at: string; status: string; timezone: string; page_title: string; slug: string; location: string | null };

const STATUS: Record<string, string> = {
  pending: "Requested: waiting for confirmation",
  confirmed: "Confirmed",
  declined: "Not accepted",
  cancelled: "Cancelled",
};

export default async function ManageBookingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const token = query.t ?? "";
  let booking: Booking | null = null;
  if (/^[0-9a-f-]{36}$/i.test(id) && /^[0-9a-f]{64}$/.test(token)) {
    const supabase = await createClient();
    const { data } = await supabase.rpc("booking_by_token", { p_id: id, p_token: token });
    booking = data as Booking | null;
  }
  if (!booking) {
    return <Notice tone="error">This link is not valid. Use the link from your booking confirmation.</Notice>;
  }
  const canCancel = (booking.status === "pending" || booking.status === "confirmed") && new Date(booking.starts_at) > new Date();

  return (
    <div className="space-y-6">
      {query.new ? <Notice tone="success">Thank you, {booking.guest_name.split(" ")[0]}. {booking.status === "pending" ? "Your request has been sent." : "Your meeting is booked."} Keep this page&apos;s link to check or cancel it.</Notice> : null}
      {query.cancelled ? <Notice tone="success">Your meeting has been cancelled.</Notice> : null}
      {query.error ? <Notice tone="error">That could not be cancelled. It may already have taken place or been changed.</Notice> : null}
      <Card>
        <CardBody className="space-y-3">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">{booking.page_title}</p>
          <h1 className="text-2xl font-semibold text-navy-900">{booking.meeting}</h1>
          <p className="flex items-center gap-2 text-sm"><CalendarCheck size={16} className="text-gold-600" /> {formatWhen(booking.starts_at, booking.timezone)} ({zoneLabel(booking.timezone, new Date(booking.starts_at))})</p>
          {booking.location ? <p className="flex items-center gap-2 text-sm"><MapPin size={16} className="text-gold-600" /> {booking.location}</p> : null}
          <p className="text-sm font-medium">{STATUS[booking.status] ?? booking.status}</p>
          {canCancel ? (
            <form action={cancelMeeting}>
              <input type="hidden" name="id" value={booking.id} />
              <input type="hidden" name="t" value={token} />
              <Button type="submit" variant="outline">Cancel this meeting</Button>
            </form>
          ) : null}
        </CardBody>
      </Card>
      <p className="text-center text-sm"><Link href={`/book/${booking.slug}`} className="underline">Book another time</Link></p>
    </div>
  );
}
