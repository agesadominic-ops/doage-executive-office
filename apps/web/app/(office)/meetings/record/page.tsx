import Link from "next/link";
import { Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { MeetingFields } from "@/components/office/meeting-fields";
import { MeetingRecorder } from "@/components/office/meeting-recorder";
import { requireOffice } from "@/lib/context";
import { createMeeting } from "../actions";

export const metadata = { title: "Record a meeting" };

export default async function RecordMeetingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  return (
    <div className="space-y-6">
      <div>
        <Link href="/meetings" className="text-sm text-muted hover:text-ink">← Meetings</Link>
        <h1 className="mt-1 text-3xl sm:text-4xl font-semibold text-navy-900">Record a meeting</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Keep this page open during the meeting, in person or on a call on speaker (including WhatsApp). When you stop and
          save, your assistant writes the summary, decisions, tasks and promises at the next review.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      <form action={createMeeting} className="space-y-6">
        <Card>
          <CardHeader title="Transcript" />
          <CardBody><MeetingRecorder /></CardBody>
        </Card>
        <Card>
          <CardHeader title="Meeting details" />
          <CardBody><MeetingFields businesses={office.businesses} defaults={{ business_id: office.selectedBusiness?.id ?? null }} hideDuration /></CardBody>
        </Card>
      </form>
    </div>
  );
}
