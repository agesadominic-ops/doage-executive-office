"use server";

import { done, explain, fail } from "@/lib/actions";
import { requireOffice } from "@/lib/context";

const BACK = "/settings/data";

/** An owner asks for a backup now. It is written in the background and listed here within a minute or two. */
export async function makeBackup() {
  const office = await requireOffice();
  if (!office.can("org.owner")) fail(BACK, "Only an owner can make a backup.");
  const { error } = await office.supabase.rpc("request_backup", { p_org: office.org.id });
  if (error) fail(BACK, explain(error));
  done(BACK, "Backup started. Refresh this page in a minute or two to download it.");
}
