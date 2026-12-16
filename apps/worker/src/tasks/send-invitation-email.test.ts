import { describe, expect, it, vi } from "vitest";
import { makeSendInvitationEmail, renderInvitation } from "./send-invitation-email.ts";

const payload = {
  invitation_id: "0193f0a0-0000-7000-8000-000000000001",
  org_id: "0193f0a0-0000-7000-8000-000000000002",
  email: "assistant@example.com",
  organisation_name: "DOAGE Holdings Ltd",
  inviter_name: "Dominic <script>",
  role_key: "assistant",
  token: "a".repeat(64),
};

describe("send_invitation_email", () => {
  it("sends the link and records success", async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const recordDelivery = vi.fn().mockResolvedValue(undefined);
    await makeSendInvitationEmail({ mailer: { sendMail }, from: "DOAGE <info@doage.co.ke>", appUrl: "https://office.example.com/", recordDelivery })(payload);
    const message = sendMail.mock.calls[0]![0];
    expect(message.to).toBe("assistant@example.com");
    expect(message.text).toContain(`https://office.example.com/invite/${"a".repeat(64)}`);
    expect(recordDelivery).toHaveBeenCalledWith(payload.invitation_id, true);
  });

  it("records the failure and throws so the queue retries", async () => {
    const recordDelivery = vi.fn().mockResolvedValue(undefined);
    const task = makeSendInvitationEmail({ mailer: { sendMail: vi.fn().mockRejectedValue(new Error("535 auth failed")) }, from: "x@y.z", appUrl: "https://a.b", recordDelivery });
    await expect(task(payload)).rejects.toThrow(/535 auth failed/);
    expect(recordDelivery).toHaveBeenCalledWith(payload.invitation_id, false, "535 auth failed");
  });

  it("rejects malformed payloads without sending", async () => {
    const sendMail = vi.fn();
    const task = makeSendInvitationEmail({ mailer: { sendMail }, from: "x@y.z", appUrl: "https://a.b", recordDelivery: vi.fn() });
    await expect(task({ ...payload, token: "short" })).rejects.toThrow();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("escapes names in the HTML body", () => {
    expect(renderInvitation(payload, "https://a.b").html).not.toContain("<script>");
  });
});
