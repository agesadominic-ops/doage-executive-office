import { describe, expect, it } from "vitest";
import { assigneeColumns, isOverdue, parseAssignee } from "./issues";

const form = (v: Record<string, string>) => (k: string) => v[k] ?? "";

describe("issue assignee", () => {
  it("reads a team member, an outside party or nobody", () => {
    expect(parseAssignee(form({}), ["m1"])).toEqual({ kind: "none" });
    expect(parseAssignee(form({ assignee: "m1" }), ["m1"])).toEqual({ kind: "member", membershipId: "m1" });
    expect(parseAssignee(form({ assignee: "m2" }), ["m1"])).toEqual({ error: "Choose someone from the list." });
    expect(parseAssignee(form({ assignee: "external", assignee_email: "A@B.co" }), [])).toEqual({ kind: "external", name: null, email: "a@b.co", company: null });
    expect(parseAssignee(form({ assignee: "external" }), [])).toHaveProperty("error");
    expect(parseAssignee(form({ assignee: "external", assignee_email: "nope" }), [])).toHaveProperty("error");
  });

  it("clears the other kind of assignee", () => {
    expect(assigneeColumns({ kind: "member", membershipId: "m1" })).toEqual({ assignee_membership_id: "m1", assignee_name: null, assignee_email: null, assignee_company: null });
  });

  it("marks open issues past their due date as overdue", () => {
    expect(isOverdue("open", "2026-12-16", "2026-12-17")).toBe(true);
    expect(isOverdue("resolved", "2026-12-16", "2026-12-17")).toBe(false);
    expect(isOverdue("open", "2026-12-17", "2026-12-17")).toBe(false);
    expect(isOverdue("open", null, "2026-12-17")).toBe(false);
  });
});
