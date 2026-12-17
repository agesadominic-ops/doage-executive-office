import { describe, expect, it } from "vitest";
import { receiptType, workingDays } from "./requests";

describe("workingDays", () => {
  it("counts weekdays only, both ends included", () => {
    expect(workingDays("2026-12-21", "2026-12-25")).toBe(5); // Mon to Fri
    expect(workingDays("2026-12-18", "2026-12-21")).toBe(2); // Fri to Mon
    expect(workingDays("2026-12-19", "2026-12-20")).toBe(0); // a weekend
    expect(workingDays("2026-12-25", "2026-12-21")).toBe(0);
  });
});

describe("receiptType", () => {
  it("accepts photos and PDFs up to 4 MB", () => {
    expect(receiptType("IMG_0042.HEIC", 1000)).toEqual({ ok: true, mime: "image/heic" });
    expect(receiptType("receipt.pdf", 5 * 1024 * 1024).ok).toBe(false);
    expect(receiptType("receipt.exe", 100).ok).toBe(false);
  });
});
