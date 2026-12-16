import type { SupabaseClient } from "@supabase/supabase-js";

export type Guest = { name: string | null; email: string };

const EMAIL = /[^\s<>,;"]+@[^\s<>,;"]+\.[^\s<>,;"]+/;

/**
 * Reads people typed one per line or separated by commas or semicolons, as
 * "Name <email>", "Name email" or a bare email. Returns the people and anything it could not read.
 */
export function parseGuests(input: string): { guests: Guest[]; invalid: string[] } {
  const guests: Guest[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.split(/[\n;]|,(?![^<]*>)/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(EMAIL);
    if (!m) { invalid.push(part); continue; }
    const email = m[0].toLowerCase();
    const name = part.replace(m[0], "").replace(/[<>"()]/g, "").trim() || null;
    if (seen.has(email)) continue;
    seen.add(email);
    guests.push({ name, email });
  }
  return { guests, invalid };
}

/** The next quarter hour in Nairobi as a datetime-local value: the "as soon as possible" default. */
export function nextQuarterHour(now = new Date()) {
  const ms = 15 * 60_000;
  const next = new Date(Math.ceil((now.getTime() + 60_000) / ms) * ms);
  return new Date(next.getTime() + 3 * 3600_000).toISOString().slice(0, 16);
}

type Db = Pick<SupabaseClient, "from">;

const nairobi = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Things already in the host's diary that overlap the chosen time, described for a person. */
export async function findClashes(db: Db, membershipId: string, start: Date, end: Date): Promise<string[]> {
  const s = start.toISOString();
  const e = end.toISOString();
  const [busy, bookings, invites] = await Promise.all([
    db.from("calendar_busy").select("busy").eq("membership_id", membershipId).overlaps("busy", `[${s},${e})`).limit(5),
    db.from("bookings").select("meeting_name, guest_name, starts_at").eq("host_membership_id", membershipId).in("status", ["pending", "confirmed"]).lt("starts_at", e).gt("ends_at", s).limit(5),
    db.from("meeting_invites").select("title, starts_at").eq("host_membership_id", membershipId).eq("status", "scheduled").lt("starts_at", e).gt("ends_at", s).limit(5),
  ]);
  const out: string[] = [];
  for (const b of (bookings.data ?? []) as { meeting_name: string; guest_name: string; starts_at: string }[]) {
    out.push(`a booking with ${b.guest_name} (${nairobi.format(new Date(b.starts_at))})`);
  }
  for (const m of (invites.data ?? []) as { title: string; starts_at: string }[]) {
    out.push(`"${m.title}" (${nairobi.format(new Date(m.starts_at))})`);
  }
  if ((busy.data ?? []).length) out.push("a busy time in your connected calendar");
  return out;
}
