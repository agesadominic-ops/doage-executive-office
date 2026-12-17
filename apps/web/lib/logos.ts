export const LOGO_BUCKET = "brand-logos";
export const LOGO_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const MAX_LOGO_BYTES = 1024 * 1024;

/** Only logos stored in this app's public logo bucket are shown, never an arbitrary address. */
export function isLogoUrl(url: string | null | undefined, supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""): url is string {
  if (!url || !supabaseUrl) return false;
  return url.startsWith(`${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/${LOGO_BUCKET}/`);
}

export function logoPath(orgId: string, target: { kind: "org" } | { kind: "business"; id: string }, mime: string, now = Date.now()) {
  const ext = LOGO_TYPES[mime];
  if (!ext) return null;
  return target.kind === "org" ? `${orgId}/org/logo-${now}.${ext}` : `${orgId}/business/${target.id}/logo-${now}.${ext}`;
}
