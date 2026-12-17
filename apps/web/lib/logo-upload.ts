import "server-only";
import type { Office } from "@/lib/context";
import { LOGO_BUCKET, LOGO_TYPES, MAX_LOGO_BYTES, logoPath } from "@/lib/logos";

/** Stores an uploaded logo in the public logo bucket and returns its address, or a message to show. */
export async function storeLogo(office: Office, form: FormData, target: { kind: "org" } | { kind: "business"; id: string }): Promise<{ url: string } | { error: string }> {
  const file = form.get("logo");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a logo image first." };
  if (!LOGO_TYPES[file.type]) return { error: "Use a PNG, JPG or WebP image." };
  if (file.size > MAX_LOGO_BYTES) return { error: "The logo can be up to 1 MB. Save it smaller and try again." };
  const path = logoPath(office.org.id, target, file.type);
  if (!path) return { error: "Use a PNG, JPG or WebP image." };
  const { error } = await office.supabase.storage.from(LOGO_BUCKET).upload(path, file, { contentType: file.type, upsert: false, cacheControl: "31536000" });
  if (error) return { error: /row-level|permission|unauthori[sz]ed/i.test(error.message) ? "You do not have permission to change this logo." : error.message };
  return { url: office.supabase.storage.from(LOGO_BUCKET).getPublicUrl(path).data.publicUrl };
}
