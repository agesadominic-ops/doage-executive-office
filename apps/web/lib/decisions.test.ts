import { describe, expect, it } from "vitest";
import { nextReview, optionsToText, parseOptions, tally, titleFrom } from "./decisions";

describe("decisions", () => {
  it("reads one option per line, with an optional detail after a colon", () => {
    expect(parseOptions("1. Sign the lease: five years, KES 400k a month\n\n- Keep looking\n")).toEqual([
      { label: "Sign the lease", detail: "five years, KES 400k a month" },
      { label: "Keep looking" },
    ]);
    expect(optionsToText(parseOptions("A: x\nB"))).toBe("A: x\nB");
  });

  it("finds the option the committee leans towards, and no leader on a tie", () => {
    const t = tally([
      { stance: "support", recommended_option: 0 },
      { stance: "oppose", recommended_option: 1 },
      { stance: "support_with_conditions", recommended_option: 0 },
      { stance: "need_more_information", recommended_option: null },
    ], 2);
    expect(t.votes).toEqual([2, 1]);
    expect(t.leading).toBe(0);
    expect(t.stances.need_more_information).toBe(1);
    expect(tally([{ stance: "support", recommended_option: 0 }, { stance: "support", recommended_option: 1 }], 2).leading).toBeNull();
  });

  it("makes a short title from the first sentence or line", () => {
    expect(titleFrom("Can we get a draft JD for tomorrow? Also guide us on how to work together.")).toBe("Can we get a draft JD for tomorrow?");
    expect(titleFrom("\n\nSouth Africa MD\nmore text")).toBe("South Africa MD");
    const long = titleFrom("we agreed Genine to be our south africa Md and she will hold the shares on our behalf because of the bee certificate");
    expect(long.length).toBeLessThanOrEqual(81);
    expect(long.endsWith("…")).toBe(true);
    expect(titleFrom("ok")).toBe("Request for the committee");
  });

  it("finds the next scheduled review", () => {
    expect(nextReview(new Date("2026-12-17T06:10:00Z")).toISOString()).toBe("2026-12-17T09:43:00.000Z");
    expect(nextReview(new Date("2026-12-17T15:00:00Z")).toISOString()).toBe("2026-12-18T03:43:00.000Z");
  });
});
