import { describe, expect, it } from "vitest";
import { optionsToText, parseOptions, tally } from "./decisions";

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
});
