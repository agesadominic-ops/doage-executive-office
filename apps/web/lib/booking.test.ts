import { describe, expect, it } from "vitest";
import { addDays, formatTime, groupByDay, isValidTimeZone, localToIso, SLUG_PATTERN, zoneLabel } from "./booking";

describe("booking helpers", () => {
  it("groups slots by the page's local day, not UTC", () => {
    // 22:30 UTC on 1 Dec is 01:30 on 2 Dec in Nairobi.
    const groups = groupByDay(["2026-12-01T06:00:00Z", "2026-12-01T22:30:00Z"], "Africa/Nairobi");
    expect(groups.map((g) => g.day)).toEqual(["2026-12-01", "2026-12-02"]);
    expect(formatTime("2026-12-01T06:00:00Z", "Africa/Nairobi")).toBe("09:00");
  });

  it("validates slugs and time zones", () => {
    expect(SLUG_PATTERN.test("dominic")).toBe(true);
    expect(SLUG_PATTERN.test("doage-advisory-intro")).toBe(true);
    expect(SLUG_PATTERN.test("Bad Slug")).toBe(false);
    expect(SLUG_PATTERN.test("-x")).toBe(false);
    expect(isValidTimeZone("Africa/Nairobi")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
    expect(zoneLabel("Africa/Nairobi")).toMatch(/EAT|GMT\+3/);
  });

  it("adds days across month ends", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
  it("converts page-local times to instants", () => {
    expect(localToIso("2026-12-20T14:30", "Africa/Nairobi")).toBe("2026-12-20T11:30:00.000Z");
    expect(localToIso("2026-07-01T09:00", "Europe/London")).toBe("2026-07-01T08:00:00.000Z");
    expect(localToIso("bad", "Africa/Nairobi")).toBeNull();
  });
});
