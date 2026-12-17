import { describe, expect, it } from "vitest";
import { canEditObjective, objectiveProgress, planProgress, ratioOf, rollUp, statusOf, type Kpi, type Month, type Objective } from "./strategy";

const m = (month: number, target: number | null, actual: number | null, entries = actual === null ? 0 : 1): Month => ({ month, target, actual, entries });

describe("strategy roll-ups", () => {
  it("adds up totals, averages rates and keeps the latest level", () => {
    const months = [m(1, 100, 100, 2), m(2, 100, 50), m(3, 100, null)];
    expect(rollUp({ aggregation: "sum", direction: "up" }, months)).toMatchObject({ target: 300, actual: 150, ratio: 0.5, status: "off_track" });
    expect(rollUp({ aggregation: "average", direction: "up" }, months)).toMatchObject({ target: 100, actual: 75, status: "off_track" });
    expect(rollUp({ aggregation: "last", direction: "up" }, [m(1, 10, 9), m(2, 20, 19)])).toMatchObject({ target: 20, actual: 19, status: "on_track" });
  });

  it("treats less-is-better figures the other way round", () => {
    expect(ratioOf(8, 10, "down")).toBe(1.25);
    expect(ratioOf(20, 10, "down")).toBe(0.5);
    expect(ratioOf(0, 10, "down")).toBe(1);
  });

  it("names the status from the share of target", () => {
    expect(statusOf(0.96, true)).toBe("on_track");
    expect(statusOf(0.85, true)).toBe("at_risk");
    expect(statusOf(0.5, true)).toBe("off_track");
    expect(statusOf(0.5, false)).toBe("no_data");
  });

  it("weights goals and caps each KPI at 100%", () => {
    const objectives: Objective[] = [
      { id: "a", parent_id: null, level: "board", title: "A", description: null, owner_membership_id: null, weight: 1, position: 0 },
      { id: "b", parent_id: "a", level: "exco", title: "B", description: null, owner_membership_id: "me", weight: 3, position: 0 },
      { id: "c", parent_id: "a", level: "exco", title: "C", description: null, owner_membership_id: null, weight: 1, position: 1 },
    ];
    const kpi = (id: string, objective_id: string) => ({ id, objective_id } as Kpi);
    const kpis = [kpi("k1", "b"), kpi("k2", "c")];
    const ratios = new Map<string, number | null>([["k1", 1.5], ["k2", 0.2]]);
    expect(objectiveProgress("a", objectives, kpis, ratios)).toBeCloseTo((1 * 3 + 0.2 * 1) / 4);
    expect(planProgress(objectives, kpis, ratios)).toBeCloseTo(0.8);
    expect(canEditObjective("b", objectives, "me", false)).toBe(true);
    expect(canEditObjective("c", objectives, "me", false)).toBe(false);
    expect(canEditObjective("c", objectives, "me", true)).toBe(true);
  });
});
