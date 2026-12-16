import { z } from "zod";

export const InvitationPayload = z.object({
  invitation_id: z.string().uuid(),
  org_id: z.string().uuid(),
  email: z.string().email(),
  organisation_name: z.string().min(1),
  inviter_name: z.string().nullable().optional(),
  role_key: z.string().min(1),
  token: z.string().regex(/^[0-9a-f]{64}$/),
});

export type Mailer = { sendMail: (message: { from: string; to: string; subject: string; text: string; html: string }) => Promise<unknown> };
export type DeliveryRecorder = (invitationId: string, ok: boolean, error?: string) => Promise<void>;

const ROLE_NAMES: Record<string, string> = { owner: "an owner", admin: "an administrator", executive: "an executive", assistant: "an executive assistant", member: "a team member", viewer: "a viewer" };

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function renderInvitation(p: z.infer<typeof InvitationPayload>, appUrl: string) {
  const link = `${appUrl.replace(/\/$/, "")}/invite/${p.token}`;
  const who = p.inviter_name ? `${p.inviter_name} has` : "You have been";
  const role = ROLE_NAMES[p.role_key] ?? "a member";
  const subject = `Invitation to ${p.organisation_name} on DOAGE Executive Office`;
  const text = [
    `${who} invited you to join ${p.organisation_name} on DOAGE Executive Office as ${role}.`,
    "",
    `Accept the invitation: ${link}`,
    "",
    "The link works only for this email address and expires in 7 days.",
    "If you were not expecting this, you can ignore this email.",
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;background:#F7F4EC;padding:32px;color:#141C2B">
<div style="max-width:520px;margin:auto;background:#fff;border:1px solid #DDD8CB;border-radius:12px;padding:32px">
<p style="font-family:Georgia,serif;font-size:22px;color:#0E1A2B;margin:0 0 16px">DOAGE Executive Office</p>
<p>${escapeHtml(who)} invited you to join <strong>${escapeHtml(p.organisation_name)}</strong> as ${escapeHtml(role)}.</p>
<p style="margin:28px 0"><a href="${escapeHtml(link)}" style="background:#0E1A2B;color:#F4EFE4;padding:12px 20px;border-radius:8px;text-decoration:none">Accept invitation</a></p>
<p style="font-size:13px;color:#3C4658">The link works only for this email address and expires in 7 days. If you were not expecting this, you can ignore this email.</p>
</div></body></html>`;
  return { subject, text, html };
}

/**
 * Sends an invitation email. Throwing makes graphile-worker retry with exponential backoff;
 * every attempt's outcome is recorded on the invitation and in the audit trail.
 */
export function makeSendInvitationEmail(deps: { mailer: Mailer; from: string; appUrl: string; recordDelivery: DeliveryRecorder }) {
  return async (rawPayload: unknown) => {
    const payload = InvitationPayload.parse(rawPayload);
    const message = renderInvitation(payload, deps.appUrl);
    try {
      await deps.mailer.sendMail({ from: deps.from, to: payload.email, ...message });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await deps.recordDelivery(payload.invitation_id, false, reason);
      throw new Error(`Invitation email to ${payload.email} failed: ${reason}`);
    }
    await deps.recordDelivery(payload.invitation_id, true);
  };
}
