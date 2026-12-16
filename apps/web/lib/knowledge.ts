/** Rules for files in the Knowledge Centre, kept apart from the server action so they can be tested. */

/** Vercel's free plan accepts request bodies up to 4.5 MB, so uploads stop just under that. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const ALLOWED: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

export const ACCEPT = Object.keys(ALLOWED).map((e) => `.${e}`).join(",");

/** Text formats whose words go into search. */
const TEXT_EXTENSIONS = new Set(["txt", "md", "csv"]);

export function extensionOf(name: string) {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name);
  return m ? m[1]!.toLowerCase() : "";
}

/** A storage-safe file name: letters, digits, dots, dashes and underscores only. */
export function safeFileName(name: string) {
  const ext = extensionOf(name);
  const base = name.replace(/\.[^.]*$/, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return `${(base || "file").slice(0, 150)}${ext ? `.${ext}` : ""}`;
}

/** Checks a file before upload and says what is wrong in plain words, or returns its type. */
export function checkUpload(name: string, size: number): { ok: true; mime: string; isText: boolean } | { ok: false; error: string } {
  if (size <= 0) return { ok: false, error: "Choose a file to upload." };
  if (size > MAX_UPLOAD_BYTES) return { ok: false, error: "Files can be up to 4 MB on the free plan." };
  const ext = extensionOf(name);
  const mime = ALLOWED[ext];
  if (!mime) return { ok: false, error: "That file type is not supported. Use PDF, Word, Excel, PowerPoint, text, CSV or an image." };
  return { ok: true, mime, isText: TEXT_EXTENSIONS.has(ext) };
}

export function parseTags(value: string) {
  return [...new Set(value.split(",").map((t) => t.trim().toLowerCase()).filter((t) => t.length > 0 && t.length <= 40))].slice(0, 20);
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
