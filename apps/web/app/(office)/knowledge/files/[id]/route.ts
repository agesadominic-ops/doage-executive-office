import { NextResponse, type NextRequest } from "next/server";
import { requireOffice } from "@/lib/context";

/**
 * Opens a Knowledge Centre file. The document row is read with the user's own session, so
 * row-level security decides access; the file itself is served through a one-minute signed link.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const office = await requireOffice();
  const { data: doc } = await office.supabase.from("documents").select("storage_path, file_name").eq("id", id).maybeSingle<{ storage_path: string; file_name: string }>();
  if (!doc) return new NextResponse("Not found", { status: 404 });
  const { data, error } = await office.supabase.storage.from("knowledge").createSignedUrl(doc.storage_path, 60, { download: doc.file_name });
  if (error || !data) return new NextResponse("The file could not be opened.", { status: 502 });
  return NextResponse.redirect(data.signedUrl, { status: 303, headers: { "Cache-Control": "no-store" } });
}
