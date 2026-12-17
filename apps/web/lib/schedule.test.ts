import { describe, expect, it } from "vitest";
import { nextQuarterHour, parseGuests } from "./schedule";

describe("parseGuests", () => {
  it("reads names and emails in the usual forms and drops repeats", () => {
    const r = parseGuests('Wanjiru Kamau <Wanjiru@NCBA.co.ke>, peter@devicera.africa\n"Ann Otieno" ann@example.com; wanjiru@ncba.co.ke');
    expect(r.guests).toEqual([
      { name: "Wanjiru Kamau", email: "wanjiru@ncba.co.ke" },
      { name: null, email: "peter@devicera.africa" },
      { name: "Ann Otieno", email: "ann@example.com" },
    ]);
    expect(r.invalid).toEqual([]);
  });

  it("reports what it could not read", () => {
    expect(parseGuests("John from the bank").invalid).toEqual(["John from the bank"]);
  });
});

describe("nextQuarterHour", () => {
  it("rounds up to the next quarter hour in Nairobi", () => {
    expect(nextQuarterHour(new Date("2026-12-16T17:07:00Z"))).toBe("2026-12-16T20:15");
    expect(nextQuarterHour(new Date("2026-12-16T17:14:30Z"))).toBe("2026-12-16T20:30");
  });
});
