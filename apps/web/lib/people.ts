import "server-only";
import type { Office } from "@/lib/context";

export type Person = { membershipId: string; userId: string; name: string; email: string; roleKey: string; status: string; title: string | null };

/** Members of the current organisation with their names. Visible to every member (RLS). */
export async function listPeople(office: Office): Promise<Person[]> {
  const { data: members, error } = await office.supabase
    .from("memberships")
    .select("id, user_id, status, title, roles(key)")
    .eq("org_id", office.org.id)
    .order("created_at")
    .returns<Array<{ id: string; user_id: string; status: string; title: string | null; roles: { key: string } | null }>>();
  if (error) throw new Error(error.message);
  const ids = (members ?? []).map((m) => m.user_id);
  const { data: profiles } = ids.length
    ? await office.supabase.from("profiles").select("id, full_name, email").in("id", ids)
    : { data: [] as Array<{ id: string; full_name: string | null; email: string | null }> };
  const byId = new Map((profiles ?? []).map((p) => [p.id, p]));
  return (members ?? []).map((m) => {
    const p = byId.get(m.user_id);
    return { membershipId: m.id, userId: m.user_id, name: p?.full_name || p?.email || "Unknown", email: p?.email ?? "", roleKey: m.roles?.key ?? "", status: m.status, title: m.title };
  });
}
