import "server-only";
import { redirect } from "next/navigation";

/** Sends the user back to a page with an error banner. Messages are shown as plain text. */
export function fail(path: string, message: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(message)}`);
}

export function done(path: string, message: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}notice=${encodeURIComponent(message)}`);
}

/** Maps a Postgres or PostgREST error to a message a person can act on. */
export function explain(error: { message: string; code?: string; hint?: string | null } | null): string {
  if (!error) return "Something went wrong.";
  if (error.hint === "upgrade_plan" && error.message.startsWith("Your company has reached")) return `${error.message}. Ask the administrator to raise it.`;
  if (error.hint === "upgrade_plan") return `${error.message}. Upgrade the plan to add more.`;
  if (error.code === "42501" || /row-level security|permission denied/i.test(error.message)) return "You do not have permission to do that.";
  if (error.code === "23505") return "That already exists. Choose a different name or address.";
  if (error.code === "23514") return "Some of the values are not valid.";
  return error.message;
}

export function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export function optional(form: FormData, key: string): string | null {
  const v = str(form, key);
  return v === "" ? null : v;
}
