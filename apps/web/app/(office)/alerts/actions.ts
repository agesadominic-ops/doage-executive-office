"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { done, fail } from "@/lib/actions";
import { requireOffice } from "@/lib/context";

const BACK = "/alerts";

const Subscription = z.object({
  endpoint: z.string().url().startsWith("https://").max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

/** Called from the browser after it signs this device up for notifications. */
export async function savePushSubscription(sub: unknown, device: string | null): Promise<{ ok: boolean; message?: string }> {
  const office = await requireOffice();
  const parsed = Subscription.safeParse(sub);
  if (!parsed.success) return { ok: false, message: "This browser gave an unexpected answer. Try again." };
  const { error } = await office.supabase.rpc("save_push_subscription", {
    p_endpoint: parsed.data.endpoint, p_p256dh: parsed.data.keys.p256dh, p_auth: parsed.data.keys.auth, p_device: device?.slice(0, 120) ?? null,
  });
  return error ? { ok: false, message: "Notifications could not be switched on. Try again." } : { ok: true };
}

export async function removePushSubscription(endpoint: string): Promise<{ ok: boolean }> {
  const office = await requireOffice();
  const { error } = await office.supabase.rpc("remove_push_subscription", { p_endpoint: endpoint });
  return { ok: !error };
}

export async function markAllRead() {
  const office = await requireOffice();
  await office.supabase.rpc("mark_notifications_read", { p_ids: null });
  revalidatePath("/", "layout");
  done(BACK, "All alerts marked as read.");
}

export async function setEveryEmail(form: FormData) {
  const office = await requireOffice();
  const { error } = await office.supabase.rpc("set_notification_settings", { p_every_email: form.get("every_email") === "on" });
  if (error) fail(BACK, "The setting could not be saved.");
  revalidatePath(BACK);
  done(BACK, form.get("every_email") === "on" ? "You will be alerted for every new email." : "You will be alerted only for mail that needs your reply.");
}

/** Opening an alert marks it read, then goes where it points. */
export async function openAlert(form: FormData) {
  const office = await requireOffice();
  const id = z.string().uuid().safeParse(form.get("id"));
  const url = typeof form.get("url") === "string" && /^\/[^/]/.test(form.get("url") as string) ? (form.get("url") as string) : "/today";
  if (id.success) await office.supabase.rpc("mark_notifications_read", { p_ids: [id.data] });
  revalidatePath("/", "layout");
  redirect(url);
}
