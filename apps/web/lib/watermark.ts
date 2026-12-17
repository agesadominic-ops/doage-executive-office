import "server-only";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { describeDevice } from "./device";

export { describeDevice };

/** File types that get a watermark. Others are served as they are (and still logged). */
export function canWatermark(mime: string): boolean {
  return mime === "application/pdf" || mime === "image/png" || mime === "image/jpeg" || mime === "image/webp";
}

/** Who opened a file, where from, as the hosting network reports it. */
export function requestInfo(headers: Headers) {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip") || null;
  const decode = (v: string | null) => {
    if (!v) return null;
    try { return decodeURIComponent(v); } catch { return v; }
  };
  const ua = headers.get("user-agent");
  return {
    ip,
    city: decode(headers.get("x-vercel-ip-city")),
    region: decode(headers.get("x-vercel-ip-country-region")),
    country: headers.get("x-vercel-ip-country"),
    userAgent: ua ? ua.slice(0, 400) : null,
    device: describeDevice(ua),
  };
}

function wrapSvgText(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Stamps every page with a faint diagonal mark and a footer line. pdf-lib's standard fonts only take Latin-1. */
export async function watermarkPdf(bytes: Uint8Array, mark: string, footer: string): Promise<Uint8Array> {
  const latin = (s: string) => s.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const markText = latin(mark);
  const footerText = latin(footer);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const size = Math.max(10, Math.min(width, height) / 32);
    const textWidth = font.widthOfTextAtSize(markText, size);
    for (let y = -height; y < height * 1.5; y += size * 7) {
      for (let x = -width; x < width * 1.5; x += textWidth + size * 4) {
        page.drawText(markText, { x, y, size, font, color: rgb(0.45, 0.45, 0.5), opacity: 0.14, rotate: degrees(30) });
      }
    }
    const fsize = Math.max(6, Math.min(9, width / 70));
    page.drawText(footerText, { x: 18, y: 10, size: fsize, font, color: rgb(0.35, 0.35, 0.4), opacity: 0.8, maxWidth: width - 36 });
  }
  return doc.save({ useObjectStreams: true });
}

/** Overlays the same mark on an image and keeps its format. */
export async function watermarkImage(bytes: Uint8Array, mime: string, mark: string, footer: string): Promise<Uint8Array> {
  const image = sharp(bytes, { failOn: "none" }).rotate();
  const meta = await image.metadata();
  const width = meta.autoOrient?.width ?? meta.width ?? 1000;
  const height = meta.autoOrient?.height ?? meta.height ?? 1000;
  const size = Math.max(12, Math.round(Math.min(width, height) / 28));
  const rows: string[] = [];
  for (let y = 0; y < height * 2; y += size * 6) {
    rows.push(`<text x="${-width}" y="${y - height / 2}" font-size="${size}">${wrapSvgText(`${mark}     `.repeat(12))}</text>`);
  }
  const fsize = Math.max(10, Math.round(size * 0.6));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<g transform="rotate(-30 ${width / 2} ${height / 2})" fill="#666" fill-opacity="0.18" font-family="sans-serif">${rows.join("")}</g>
<rect x="0" y="${height - fsize * 2}" width="${width}" height="${fsize * 2}" fill="#fff" fill-opacity="0.7"/>
<text x="${fsize}" y="${height - fsize * 0.6}" font-size="${fsize}" font-family="sans-serif" fill="#333">${wrapSvgText(footer)}</text>
</svg>`;
  const out = image.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]);
  const buf = mime === "image/png" ? await out.png().toBuffer() : mime === "image/webp" ? await out.webp({ quality: 90 }).toBuffer() : await out.jpeg({ quality: 90 }).toBuffer();
  return new Uint8Array(buf);
}
