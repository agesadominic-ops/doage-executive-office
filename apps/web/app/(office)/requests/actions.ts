"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { safeFileName } from "@/lib/knowledge";
import { EXPENSE_CATEGORIES, LEAVE_TYPES, receiptType, workingDays } from "@/lib/requests";

const BACK = "/requests";
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");

function refresh() {
  revalidatePath("/requests");
  revalidatePath("/today");
}

export async function askLeave(form: FormData) {
  const office = await requireOffice();
  const parsed = z.object({
    leave_type: z.enum(LEAVE_TYPES.map((t) => t.key) as [string, ...string[]]),
    starts_on: date, ends_on: date, note: z.string().max(2000).nullable(),
  }).safeParse({ leave_type: str(form, "leave_type"), starts_on: str(form, "starts_on"), ends_on: str(form, "ends_on"), note: optional(form, "note") });
  if (!parsed.success) fail(BACK, parsed.error.issues[0]?.message ?? "Check the form.");
  const { starts_on, ends_on } = parsed.data;
  if (ends_on < starts_on) fail(BACK, "The last day must be on or after the first day.");
  const typed = Number(str(form, "days"));
  const days = str(form, "days") !== "" && typed > 0 ? Math.round(typed * 2) / 2 : workingDays(starts_on, ends_on);
  if (!days) fail(BACK, "Those dates are all weekend days. Enter the number of days if you need them.");
  const { error } = await office.supabase.from("staff_requests").insert({
    org_id: office.org.id, membership_id: office.membership.id, kind: "leave", ...parsed.data, days,
  });
  if (error) fail(BACK, explain(error));
  refresh();
  done(BACK, `Leave request sent (${days} working day${days === 1 ? "" : "s"}). You will be told when it is decided.`);
}

export async function claimExpense(form: FormData) {
  const office = await requireOffice();
  const parsed = z.object({
    amount: z.number().positive("Enter the amount.").max(1e11),
    currency: z.string().regex(/^[A-Z]{3}$/, "Choose a currency."),
    spent_on: date,
    category: z.enum(EXPENSE_CATEGORIES),
    business_id: z.string().uuid().nullable(),
    note: z.string().max(2000).nullable(),
  }).safeParse({
    amount: Number(str(form, "amount").replace(/,/g, "")), currency: str(form, "currency"), spent_on: str(form, "spent_on"),
    category: str(form, "category"), business_id: optional(form, "business_id"), note: optional(form, "note"),
  });
  if (!parsed.success) fail(BACK, parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail(BACK, "That business was not found.");
  const file = form.get("receipt");
  let receipt: { path: string; mime: string; size: number; file: File } | null = null;
  if (file instanceof File && file.size > 0) {
    const t = receiptType(file.name, file.size);
    if (!t.ok) fail(BACK, t.error);
    receipt = { path: `${office.org.id}/${randomUUID()}-${safeFileName(file.name)}`, mime: t.mime, size: file.size, file };
  }
  const { error } = await office.supabase.from("staff_requests").insert({
    org_id: office.org.id, membership_id: office.membership.id, kind: "expense", ...parsed.data,
    receipt_path: receipt?.path ?? null, receipt_mime: receipt?.mime ?? null, receipt_size: receipt?.size ?? null,
  });
  if (error) fail(BACK, explain(error));
  if (receipt) {
    const up = await office.supabase.storage.from("receipts").upload(receipt.path, receipt.file, { contentType: receipt.mime, upsert: false });
    if (up.error) { refresh(); fail(BACK, `The claim was sent, but the receipt did not upload: ${up.error.message}`); }
  }
  refresh();
  done(BACK, "Expense claim sent. You will be told when it is decided.");
}

export async function decideRequest(form: FormData) {
  const office = await requireOffice();
  const status = str(form, "status");
  const back = status === "cancelled" ? BACK : `${BACK}?view=approve`;
  const { error } = await office.supabase.rpc("decide_staff_request", { p_id: str(form, "id"), p_status: status, p_note: optional(form, "note") });
  if (error) fail(back, explain(error));
  refresh();
  done(back, status === "approved" ? "Approved. They have been told." : status === "declined" ? "Declined. They have been told." : "Request cancelled.");
}
