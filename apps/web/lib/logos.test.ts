import { describe, expect, it } from "vitest";
import { isLogoUrl, logoPath } from "./logos";

describe("logos", () => {
  it("builds paths the storage rules accept", () => {
    expect(logoPath("o1", { kind: "org" }, "image/png", 5)).toBe("o1/org/logo-5.png");
    expect(logoPath("o1", { kind: "business", id: "b1" }, "image/jpeg", 5)).toBe("o1/business/b1/logo-5.jpg");
    expect(logoPath("o1", { kind: "org" }, "image/svg+xml")).toBeNull();
  });

  it("shows only logos from the app's own bucket", () => {
    const base = "https://x.supabase.co";
    expect(isLogoUrl(`${base}/storage/v1/object/public/brand-logos/o1/org/logo.png`, base)).toBe(true);
    expect(isLogoUrl("https://evil.example/logo.png", base)).toBe(false);
    expect(isLogoUrl(null, base)).toBe(false);
  });
});
