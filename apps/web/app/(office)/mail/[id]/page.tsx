import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui/card";
import { requireOffice } from "@/lib/context";
import { formatDateTime } from "@/lib/utils";

export const metadata = { title: "Message" };

type Message = {
  id: string;
  subject: string | null;
  from_name: string | null;
  from_address: string | null;
  to_addresses: string[];
  cc_addresses: string[];
  sent_at: string | null;
  body_text: string | null;
  has_attachments: boolean;
  is_read: boolean;
  mail_accounts: { email_address: string } | null;
};

export default async function MessagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const office = await requireOffice();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: m } = await office.supabase
    .from("mail_messages")
    .select("id, subject, from_name, from_address, to_addresses, cc_addresses, sent_at, body_text, has_attachments, is_read, mail_accounts(email_address)")
    .eq("id", id)
    .eq("org_id", office.org.id)
    .maybeSingle<Message>();
  if (!m) notFound();
  // Marks it read in the office only; the message on the mail server is left unchanged.
  if (!m.is_read) await office.supabase.from("mail_messages").update({ is_read: true }).eq("id", m.id);

  return (
    <div className="space-y-4">
      <Link href="/mail" className="text-sm underline">Back to mail</Link>
      <Card>
        <CardHeader title={m.subject || "(no subject)"} description={m.mail_accounts?.email_address} />
        <CardBody className="space-y-4">
          <dl className="grid gap-1 text-sm sm:grid-cols-[80px_1fr]">
            <dt className="text-muted">From</dt>
            <dd>{m.from_name ? `${m.from_name} <${m.from_address}>` : m.from_address}</dd>
            <dt className="text-muted">To</dt>
            <dd className="break-words">{m.to_addresses.join(", ") || "—"}</dd>
            {m.cc_addresses.length ? (<><dt className="text-muted">Cc</dt><dd className="break-words">{m.cc_addresses.join(", ")}</dd></>) : null}
            <dt className="text-muted">Date</dt>
            <dd>{m.sent_at ? formatDateTime(m.sent_at, office.profile.timezone) : "—"}</dd>
          </dl>
          {m.has_attachments ? <Badge>Has attachments (open them in your mail app for now)</Badge> : null}
          <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-ink">{m.body_text || "This message has no text body."}</pre>
        </CardBody>
      </Card>
    </div>
  );
}
