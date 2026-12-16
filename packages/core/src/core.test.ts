import { describe, expect, it } from "vitest";
import { MATTER_STATUSES, OPEN_MATTER_STATUSES, daysWaiting, matterUrgency } from "./matters";
import { agendaGaps, assignableRoles, HUMAN_ONLY_PERMISSIONS, isOverdue, roleHas, ROLES, slugify, todayIn } from "./index";

describe("roles", () => {
  it("never lets an assistant or viewer do anything by default", () => {
    expect(ROLES.assistant.permissions).toEqual([]);
    expect(ROLES.viewer.permissions).toEqual([]);
  });
  it("keeps owner assignment to owners", () => {
    expect(assignableRoles("owner")).toContain("owner");
    expect(assignableRoles("admin")).not.toContain("owner");
    expect(assignableRoles("member")).toEqual([]);
  });
  it("requires MFA for every role that can act on the whole organisation", () => {
    for (const [key, role] of Object.entries(ROLES)) {
      if (role.permissions.includes("business.view_all")) expect(role.requiresMfa, key).toBe(true);
    }
  });
  it("marks approval, sending and money as human-only", () => {
    expect(HUMAN_ONLY_PERMISSIONS).toEqual(expect.arrayContaining(["decisions.approve", "mail.send_approved"]));
    expect(roleHas("executive", "decisions.approve")).toBe(true);
  });
});

describe("slugify", () => {
  it("matches the database slug rule", () => {
    expect(slugify("DOAGE Holdings / DOAGE Advisory")).toBe("doage-holdings-doage-advisory");
    expect(slugify("Prova Help")).toBe("prova-help");
    expect(slugify("Café & Co")).toBe("cafe-and-co");
    expect(slugify("!")).toBe("");
  });
});

describe("agenda", () => {
  it("flags missing owners and deadlines on open items only", () => {
    expect(agendaGaps({ status: "open", due_date: null, owner_membership_id: null, owner_label: null })).toEqual(["owner", "deadline"]);
    expect(agendaGaps({ status: "done", due_date: null, owner_membership_id: null, owner_label: null })).toEqual([]);
  });
  it("computes overdue against the user's local date", () => {
    expect(isOverdue({ status: "open", due_date: "2026-12-15" }, "2026-12-16")).toBe(true);
    expect(isOverdue({ status: "done", due_date: "2026-12-15" }, "2026-12-16")).toBe(false);
    expect(isOverdue({ status: "open", due_date: "2026-12-16" }, "2026-12-16")).toBe(false);
  });
  it("uses Nairobi time for today's date", () => {
    // 22:30 UTC on 15 Dec is 01:30 on 16 Dec in Nairobi (UTC+3)
    expect(todayIn("Africa/Nairobi", new Date("2026-12-15T22:30:00Z"))).toBe("2026-12-16");
  });
});


describe("matters", () => {
  it("has the eight statuses from the brief, two of them closed", () => {
    expect(MATTER_STATUSES).toHaveLength(8);
    expect(OPEN_MATTER_STATUSES).not.toContain("resolved");
    expect(OPEN_MATTER_STATUSES).not.toContain("closed");
    expect(OPEN_MATTER_STATUSES).toHaveLength(6);
  });
  it("puts overdue and replies owed first", () => {
    const sorted = [...MATTER_STATUSES].sort((a, b) => matterUrgency(a) - matterUrgency(b));
    expect(sorted.slice(0, 2)).toEqual(["overdue", "awaiting_my_response"]);
  });
  it("counts whole days waiting", () => {
    expect(daysWaiting("2026-12-10T10:00:00Z", new Date("2026-12-16T09:00:00Z"))).toBe(5);
    expect(daysWaiting("2026-12-17T10:00:00Z", new Date("2026-12-16T09:00:00Z"))).toBe(0);
  });
});
