import { NextResponse } from "next/server";
import { todayIn } from "@doage/core";
import { requireOffice } from "@/lib/context";
import { buildExport, exportFileName, isExportKind } from "@/lib/exports";
import { buildXlsx } from "@/lib/xlsx";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Downloads a list as an Excel file: /export/tasks, /export/deals ... or /export/all for everything. */
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isExportKind(kind)) return new NextResponse("Not found", { status: 404 });
  const office = await requireOffice();
  const file = buildXlsx(await buildExport(office, kind));
  const name = exportFileName(office.org.name, kind, todayIn(office.profile.timezone));
  const ascii = name.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "'");
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
