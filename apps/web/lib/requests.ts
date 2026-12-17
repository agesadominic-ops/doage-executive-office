/** Leave and expense requests: labels and small calculations shared by the page and its actions. */

export const LEAVE_TYPES = [
  { key: "annual", label: "Annual leave" },
  { key: "sick", label: "Sick leave" },
  { key: "compassionate", label: "Compassionate leave" },
  { key: "unpaid", label: "Unpaid leave" },
  { key: "other", label: "Other" },
] as const;

export const EXPENSE_CATEGORIES = ["Transport", "Meals", "Airtime and data", "Accommodation", "Office supplies", "Client entertainment", "Fuel", "Other"] as const;

export const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
const RECEIPT_TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", pdf: "application/pdf" };

export function receiptType(name: string, size: number): { ok: true; mime: string } | { ok: false; error: string } {
  if (size <= 0) return { ok: false, error: "Choose a receipt photo or PDF." };
  if (size > RECEIPT_MAX_BYTES) return { ok: false, error: "Receipts can be up to 4 MB." };
  const mime = RECEIPT_TYPES[name.toLowerCase().split(".").pop() ?? ""];
  return mime ? { ok: true, mime } : { ok: false, error: "Use a photo (JPG, PNG, WEBP, HEIC) or a PDF for the receipt." };
}

/** Weekdays from `from` to `to`, both included (dates as YYYY-MM-DD). Public holidays are not known, so they count. */
export function workingDays(from: string, to: string): number {
  const start = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  let n = 0;
  for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

export const STATUS_LABEL: Record<string, string> = { pending: "Waiting", approved: "Approved", declined: "Declined", cancelled: "Cancelled" };
export const STATUS_TONE: Record<string, "warn" | "good" | "bad" | "neutral"> = { pending: "warn", approved: "good", declined: "bad", cancelled: "neutral" };

export function leaveLabel(key: string | null) {
  return LEAVE_TYPES.find((t) => t.key === key)?.label ?? "Leave";
}
