import { describe, expect, it } from "vitest";
import { readDraft } from "./strategy-docs";

describe("readDraft", () => {
  it("keeps well-formed goals and KPIs and drops the rest", () => {
    const d = readDraft({
      summary: " Mostly aligned ", score: 72.6, gaps: ["Team goal uncovered", 3],
      objectives: [
        { title: "Grow ops revenue", level: "exco", parent_objective_id: "a", alignment: "aligned", kpis: [{ name: "Revenue", unit: "currency", annual_target: 5 }, { name: "Bad" }] },
        { level: "exco" },
        { title: "Cut delivery time", parent_index: 0, alignment: "weird" },
      ],
    });
    expect(d.summary).toBe("Mostly aligned");
    expect(d.score).toBe(73);
    expect(d.gaps).toEqual(["Team goal uncovered"]);
    expect(d.goals.map((g) => [g.index, g.title, g.alignment])).toEqual([[0, "Grow ops revenue", "aligned"], [2, "Cut delivery time", null]]);
    expect(d.goals[0]!.kpis).toEqual([{ name: "Revenue", unit: "currency", currency: "KES", annual_target: 5, aggregation: "sum", direction: "up", frequency: "monthly" }]);
    expect(d.goals[1]!.parentIndex).toBe(0);
  });

  it("copes with a missing draft", () => {
    expect(readDraft(null)).toEqual({ summary: null, score: null, gaps: [], goals: [] });
  });
});
