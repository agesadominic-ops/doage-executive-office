import { NextResponse, type NextRequest } from "next/server";
import { requireOffice } from "@/lib/context";
import { canWatermark, requestInfo, watermarkImage, watermarkPdf } from "@/lib/watermark";

export const runtime = "nodejs";
export const maxDuration = 60;

// Vercel functions can send back about 4.5 MB; bigger watermarked copies go through Storage.
const DIRECT_LIMIT = 4 * 1024 * 1024;

type Doc = { id: string; title: string; storage_path: string; file_name: string; mime: string };

function disposition(kind: "inline" | "attachment", name: string) {
  const ascii = name.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "'");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * Opens a Knowledge Centre file and records who opened it, from where. The document row is read with the user's
 * own session, so row-level security decides access. PDFs and images get a watermark with the person's email,
 * the time and their IP; other files are served through a one-minute signed link.
 * ?download=1 downloads; otherwise the browser shows the file where it can.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const office = await requireOffice();
  const download = req.nextUrl.searchParams.get("download") === "1";
  const { data: doc } = await office.supabase.from("documents").select("id, title, storage_path, file_name, mime").eq("id", id).maybeSingle<Doc>();
  if (!doc) return new NextResponse("Not found", { status: 404 });

  const info = requestInfo(req.headers);
  const when = new Intl.DateTimeFormat("en-GB", { timeZone: office.profile.timezone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(new Date());
  const place = [info.city, info.country].filter(Boolean).join(", ");

  let marked: Uint8Array | null = null;
  if (canWatermark(doc.mime)) {
    const { data: file } = await office.supabase.storage.from("knowledge").download(doc.storage_path);
    if (file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mark = `${office.user.email} · ${when}`;
      const footer = `${office.org.name} · Confidential · Opened by ${office.user.email} on ${when} from IP ${info.ip ?? "unknown"}${place ? ` (${place})` : ""}`;
      try {
        marked = doc.mime === "application/pdf" ? await watermarkPdf(bytes, mark, footer) : await watermarkImage(bytes, doc.mime, mark, footer);
      } catch {
        marked = null; // A locked or damaged file is served as it is; the log records that it had no watermark.
      }
    }
  }

  const { error: logError } = await office.supabase.rpc("log_document_access", {
    p_document: doc.id, p_action: download ? "download" : "view", p_ip: info.ip, p_device: info.device, p_user_agent: info.userAgent,
    p_city: info.city, p_region: info.region, p_country: info.country, p_watermarked: marked !== null,
  });
  if (logError) return new NextResponse("The file could not be opened.", { status: 502 });

  const noStore = { "Cache-Control": "private, no-store" };
  if (marked && marked.byteLength <= DIRECT_LIMIT) {
    return new NextResponse(Buffer.from(marked), {
      headers: { ...noStore, "Content-Type": doc.mime, "Content-Disposition": disposition(download ? "attachment" : "inline", doc.file_name), "X-Content-Type-Options": "nosniff" },
    });
  }
  if (marked) {
    const copyPath = `${office.user.id}/${doc.id}/${doc.file_name}`;
    const up = await office.supabase.storage.from("document-copies").upload(copyPath, marked, { contentType: doc.mime, upsert: true });
    if (up.error) return new NextResponse("The file could not be opened.", { status: 502 });
    const { data } = await office.supabase.storage.from("document-copies").createSignedUrl(copyPath, 60, download ? { download: doc.file_name } : undefined);
    if (!data) return new NextResponse("The file could not be opened.", { status: 502 });
    return NextResponse.redirect(data.signedUrl, { status: 303, headers: noStore });
  }
  const { data, error } = await office.supabase.storage.from("knowledge").createSignedUrl(doc.storage_path, 60, download ? { download: doc.file_name } : undefined);
  if (error || !data) return new NextResponse("The file could not be opened.", { status: 502 });
  return NextResponse.redirect(data.signedUrl, { status: 303, headers: noStore });
}
