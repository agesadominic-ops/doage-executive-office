import { describe, expect, it } from "vitest";
import { sortSignals, sourceLink } from "./radar";

describe("radar helpers", () => {
  it("sorts by importance, then most recent", () => {
    const rows = sortSignals([
      { id: "a", importance: "medium" as const, last_seen_at: "2026-12-16T10:00:00Z" },
      { id: "b", importance: "critical" as const, last_seen_at: "2026-12-10T10:00:00Z" },
      { id: "c", importance: "medium" as const, last_seen_at: "2026-12-16T12:00:00Z" },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["b", "c", "a"]);
  });

  it("links each source to the page that shows it", () => {
    expect(sourceLink("matter", "m1", null)).toEqual({ href: "/matters/m1", label: "Open the matter" });
    expect(sourceLink("deal", "d1", "prova-help")?.href).toBe("/businesses/prova-help");
    expect(sourceLink("deal", "d1", null)).toBeNull();
    expect(sourceLink("none", null, null)).toBeNull();
  });
});
