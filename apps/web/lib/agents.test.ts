import { describe, expect, it } from "vitest";
import { isAgentKey, readRecommendations, readTextList } from "./agents";

describe("agents", () => {
  it("knows the 14 seats", () => {
    expect(isAgentKey("finance")).toBe(true);
    expect(isAgentKey("ceo")).toBe(false);
  });

  it("keeps only well-formed recommendations", () => {
    expect(readRecommendations([{ title: "Cut burn", due_date: "2027-01-10", owner: "" }, { title: " " }, null, "x", { rationale: "no title" }]))
      .toEqual([{ title: "Cut burn", rationale: undefined, evidence: undefined, owner: undefined, due_date: "2027-01-10" }]);
    expect(readRecommendations([{ title: "A", due_date: "soon" }])[0]!.due_date).toBeUndefined();
    expect(readRecommendations("nope")).toEqual([]);
    expect(readTextList(["a", 1, "", "b"])).toEqual(["a", "b"]);
  });
});
