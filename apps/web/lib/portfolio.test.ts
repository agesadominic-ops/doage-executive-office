import { describe, expect, it } from "vitest";
import { ENTITIES, formValues, schemaFor } from "./portfolio";

function form(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

describe("portfolio record validation", () => {
  it("accepts a valid deal and converts its value to a number", () => {
    const spec = ENTITIES.deals;
    const parsed = schemaFor(spec).safeParse(formValues(spec, form({ name: "NCBA bancassurance", stage: "proposal", value_amount: "2500000", currency: "KES" })));
    expect(parsed.success).toBe(true);
    expect(parsed.data?.value_amount).toBe(2500000);
  });

  it("rejects negative deal values and unknown stages", () => {
    const spec = ENTITIES.deals;
    expect(schemaFor(spec).safeParse({ name: "x", value_amount: "-5" }).success).toBe(false);
    expect(schemaFor(spec).safeParse({ name: "x", stage: "maybe" }).success).toBe(false);
  });

  it("splits and validates contact email lists", () => {
    const spec = ENTITIES.contacts;
    const ok = schemaFor(spec).safeParse(formValues(spec, form({ full_name: "Jane", emails: "a@b.co, c@d.co" })));
    expect(ok.data?.emails).toEqual(["a@b.co", "c@d.co"]);
    expect(schemaFor(spec).safeParse({ full_name: "Jane", emails: "not-an-email" }).success).toBe(false);
  });

  it("drops empty optional fields so database defaults apply", () => {
    expect(formValues(ENTITIES.projects, form({ name: "Pilot", owner_name: "  " }))).toEqual({ name: "Pilot" });
  });

  it("requires risk scores between 1 and 5", () => {
    expect(schemaFor(ENTITIES.risks).safeParse({ title: "FX", likelihood: "6" }).success).toBe(false);
  });
  it("accepts monthly financials with a negative cash balance but not negative revenue", () => {
    const spec = ENTITIES.financials;
    const ok = schemaFor(spec).safeParse(formValues(spec, form({ period: "2026-11-01", revenue: "120000", expenses: "90000", cash_balance: "-5000", currency: "KES" })));
    expect(ok.success).toBe(true);
    expect(ok.data?.cash_balance).toBe(-5000);
    expect(schemaFor(spec).safeParse({ period: "2026-11-01", revenue: "-1" }).success).toBe(false);
    expect(schemaFor(spec).safeParse({ revenue: "10" }).success).toBe(false);
  });
});
