"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice, type Office } from "@/lib/context";

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.");
const HORIZONS = ["today", "week", "quarter"] as const;

/** Only these same-site pages may be returned to. */
function backPath(form: FormData) {
  const back = str(form, "back");
  return /^\/(office|today|matters\/[0-9a-f-]{36})$/.test(back) ? back : "/office";
}

function refresh() {
  revalidatePath("/office");
  revalidatePath("/today");
}

function checkBusiness(office: Office, back: string, id: string | null) {
  if (id && !office.businesses.some((b) => b.id === id)) fail(back, "That business was not found.");
}

// Priorities -----------------------------------------------------------------

export async function addPriority(form: FormData) {
  const office = await requireOffice();
  const back = backPath(form);
  const parsed = z
    .object({ title: z.string().min(2, "Write the priority.").max(300), horizon: z.enum(HORIZONS), business_id: uuid.nullable(), matter_id: uuid.nullable() })
    .safeParse({ title: str(form, "title"), horizon: str(form, "horizon") || "today", business_id: optional(form, "business_id"), matter_id: optional(form, "matter_id") });
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  checkBusiness(office, back, parsed.data.business_id);
  const { data: last } = await office.supabase
    .from("priorities")
    .select("position")
    .eq("membership_id", office.membership.id)
    .eq("horizon", parsed.data.horizon)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle<{ position: number }>();
  const { error } = await office.supabase.from("priorities").insert({
    ...parsed.data,
    org_id: office.org.id,
    membership_id: office.membership.id,
    position: (last?.position ?? 0) + 1,
  });
  if (error) fail(back, explain(error));
  refresh();
  done(back, "Priority added.");
}

export async function setPriorityDone(form: FormData) {
  const office = await requireOffice();
  const back = backPath(form);
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(back, "That priority was not found.");
  const finished = str(form, "done") === "true";
  const { error, count } = await office.supabase
    .from("priorities")
    .update({ done_at: finished ? new Date().toISOString() : null }, { count: "exact" })
    .eq("id", id.data);
  if (error || count === 0) fail(back, error ? explain(error) : "That priority was not found.");
  refresh();
  done(back, finished ? "Priority done." : "Priority reopened.");
}

/** Moves a priority up or down within its horizon, or to another horizon. */
export async function movePriority(form: FormData) {
  const office = await requireOffice();
  const back = backPath(form);
  const parsed = z
    .object({ id: uuid, direction: z.enum(["up", "down"]).nullable(), horizon: z.enum(HORIZONS).nullable() })
    .safeParse({ id: str(form, "id"), direction: optional(form, "direction"), horizon: optional(form, "horizon") });
  if (!parsed.success) fail(back, "That move is not allowed.");
  const { id, direction, horizon } = parsed.data;
  const { data: rows, error } = await office.supabase
    .from("priorities")
    .select("id, horizon, position")
    .eq("membership_id", office.membership.id)
    .is("done_at", null)
    .order("position");
  if (error) fail(back, explain(error));
  const me = (rows ?? []).find((r) => r.id === id);
  if (!me) fail(back, "That priority was not found.");

  if (horizon && horizon !== me.horizon) {
    const top = Math.max(0, ...(rows ?? []).filter((r) => r.horizon === horizon).map((r) => r.position));
    const { error: e } = await office.supabase.from("priorities").update({ horizon, position: top + 1 }).eq("id", id);
    if (e) fail(back, explain(e));
  } else if (direction) {
    const list = (rows ?? []).filter((r) => r.horizon === me.horizon);
    const i = list.findIndex((r) => r.id === id);
    const j = direction === "up" ? i - 1 : i + 1;
    const other = list[j];
    if (other) {
      // Renumber the whole list so equal positions can't get stuck.
      const order = list.map((r) => r.id);
      [order[i], order[j]] = [order[j]!, order[i]!];
      for (const [n, rid] of order.entries()) {
        const { error: e } = await office.supabase.from("priorities").update({ position: n + 1 }).eq("id", rid);
        if (e) fail(back, explain(e));
      }
    }
  }
  refresh();
  done(back, "Priorities reordered.");
}

export async function deletePriority(form: FormData) {
  const office = await requireOffice();
  const back = backPath(form);
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(back, "That priority was not found.");
  const { error } = await office.supabase.from("priorities").delete().eq("id", id.data);
  if (error) fail(back, explain(error));
  refresh();
  done(back, "Priority removed.");
}

// Private notes --------------------------------------------------------------

const noteSchema = z.object({
  title: z.string().min(1, "Give the note a title.").max(200),
  body: z.string().max(20000, "That note is too long."),
  business_id: uuid.nullable(),
  pinned: z.boolean(),
});

function readNote(form: FormData) {
  return noteSchema.safeParse({
    title: str(form, "title"),
    body: typeof form.get("body") === "string" ? (form.get("body") as string) : "",
    business_id: optional(form, "business_id"),
    pinned: form.get("pinned") === "on",
  });
}

export async function addNote(form: FormData) {
  const office = await requireOffice();
  const parsed = readNote(form);
  if (!parsed.success) fail("/office", parsed.error.issues[0]?.message ?? "Check the form.");
  checkBusiness(office, "/office", parsed.data.business_id);
  const { error } = await office.supabase.from("office_notes").insert({ ...parsed.data, org_id: office.org.id, membership_id: office.membership.id });
  if (error) fail("/office", explain(error));
  refresh();
  done("/office", "Note saved.");
}

export async function updateNote(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  const parsed = readNote(form);
  if (!id.success) fail("/office", "That note was not found.");
  if (!parsed.success) fail("/office", parsed.error.issues[0]?.message ?? "Check the form.");
  checkBusiness(office, "/office", parsed.data.business_id);
  const { error, count } = await office.supabase.from("office_notes").update(parsed.data, { count: "exact" }).eq("id", id.data);
  if (error || count === 0) fail("/office", error ? explain(error) : "That note was not found.");
  refresh();
  done("/office", "Note saved.");
}

export async function deleteNote(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/office", "That note was not found.");
  const { error } = await office.supabase.from("office_notes").delete().eq("id", id.data);
  if (error) fail("/office", explain(error));
  refresh();
  done("/office", "Note deleted.");
}

// Commitments ----------------------------------------------------------------

export async function addCommitment(form: FormData) {
  const office = await requireOffice();
  const back = backPath(form);
  const parsed = z
    .object({
      direction: z.enum(["mine", "theirs"]),
      description: z.string().min(2, "Describe the promise.").max(500),
      counterpart: z.string().max(200).nullable(),
      due_date: date.nullable(),
      business_id: uuid.nullable(),
      matter_id: uuid.nullable(),
    })
    .safeParse({
      direction: str(form, "direction"),
      description: str(form, "description"),
      counterpart: optional(form, "counterpart"),
      due_date: optional(form, "due_date"),
      business_id: optional(form, "business_id"),
      matter_id: optional(form, "matter_id"),
    });
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  checkBusiness(office, back, parsed.data.business_id);
  let values = parsed.data;
  if (values.matter_id) {
    // A promise on a matter belongs to the matter's business.
    const { data: m } = await office.supabase.from("matters").select("business_id").eq("id", values.matter_id).maybeSingle<{ business_id: string | null }>();
    if (!m) fail(back, "That matter was not found.");
    values = { ...values, business_id: m.business_id };
  }
  const { error } = await office.supabase.from("commitments").insert({
    ...values,
    org_id: office.org.id,
    owner_membership_id: office.membership.id,
  });
  if (error) fail(back, explain(error));
  refresh();
  if (values.matter_id) revalidatePath(`/matters/${values.matter_id}`);
  done(back, "Commitment recorded.");
}

export async function setCommitmentStatus(form: FormData) {
  const office = await requireOffice();
  const back = backPath(form);
  const parsed = z.object({ id: uuid, status: z.enum(["open", "done", "cancelled"]) }).safeParse({ id: str(form, "id"), status: str(form, "status") });
  if (!parsed.success) fail(back, "That status is not allowed.");
  const { error, count } = await office.supabase
    .from("commitments")
    .update({ status: parsed.data.status }, { count: "exact" })
    .eq("id", parsed.data.id)
    .eq("org_id", office.org.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to change that commitment.");
  refresh();
  if (back.startsWith("/matters/")) revalidatePath(back);
  done(back, parsed.data.status === "done" ? "Marked as kept." : parsed.data.status === "cancelled" ? "Commitment cancelled." : "Commitment reopened.");
}
