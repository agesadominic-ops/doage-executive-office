import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";

vi.mock("server-only", () => ({}));
const { canWatermark, requestInfo, watermarkImage, watermarkPdf } = await import("./watermark");

describe("watermarks", () => {
  it("stamps every page of a PDF", async () => {
    const src = await PDFDocument.create();
    src.addPage([595, 842]);
    src.addPage([842, 595]);
    const out = await watermarkPdf(await src.save(), "jane@example.com · 17 Dec 2026, 17:10 EAT", "DOAGE · Confidential · IP 41.90.1.2 (Nairobi, KE)");
    const back = await PDFDocument.load(out);
    expect(back.getPageCount()).toBe(2);
    expect(out.byteLength).toBeGreaterThan(1000);
  });

  it("stamps an image and keeps its format", async () => {
    const png = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const out = await watermarkImage(new Uint8Array(png), "image/png", "jane@example.com · 17 Dec", "Opened by jane@example.com");
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(400);
    const stats = await sharp(out).stats();
    expect(stats.channels[0]!.min).toBeLessThan(255); // something was drawn
  });

  it("knows which files it can mark and reads the network's place headers", () => {
    expect(canWatermark("application/pdf")).toBe(true);
    expect(canWatermark("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(false);
    const info = requestInfo(new Headers({ "x-forwarded-for": "41.90.1.2, 10.0.0.1", "x-vercel-ip-city": "Nair%C3%B3bi", "x-vercel-ip-country": "KE" }));
    expect(info).toMatchObject({ ip: "41.90.1.2", city: "Nairóbi", country: "KE" });
  });
});
