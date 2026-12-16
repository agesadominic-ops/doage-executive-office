"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";

const uuid = z.string().uuid();

function backTo(form: FormData) {
  const back = str(form, "back");
  return back.startsWith("/radar") ? back : "/radar";
}

function refreshPages() {
  revalidatePath("/radar");
  revalidatePath("/today");
  revalidatePath("/agenda");
}

const MESSAGES = { acknowledged: "Marked as seen.", dismissed: "Dismissed.", open: "Reopened.", actioned: "Marked as acted on." } as const;

export async function setSignalStatus(form: FormData) {
  const office = await requireOffice();
  const back = backTo(form);
  const id = uuid.safeParse(str(form, "id"));
  const status = z.enum(["acknowledged", "dismissed", "open", "actioned"]).safeParse(str(form, "status"));
  if (!id.success || !status.success) fail(back, "That signal was not found.");
  const { error } = await office.supabase.rpc("set_radar_status", { p_signal: id.data, p_status: status.data });
  if (error) fail(back, explain(error));
  refreshPages();
  done(back, MESSAGES[status.data]);
}

export async function signalToTask(form: FormData) {
  const office = await requireOffice();
  const back = backTo(form);
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(back, "That signal was not found.");
  if (!office.can("agenda.manage")) fail(back, "You do not have permission to add tasks to the agenda.");
  const { error } = await office.supabase.rpc("radar_to_action", { p_signal: id.data });
  if (error) fail(back, explain(error));
  refreshPages();
  done(back, "Added to the agenda.");
}

export async function refreshRadar(form: FormData) {
  const office = await requireOffice();
  const back = backTo(form);
  const { data, error } = await office.supabase.rpc("refresh_radar", { p_org: office.org.id });
  if (error) fail(back, explain(error));
  refreshPages();
  done(back, `Scan finished: ${data ?? 0} current finding${data === 1 ? "" : "s"} across the organisation.`);
}
