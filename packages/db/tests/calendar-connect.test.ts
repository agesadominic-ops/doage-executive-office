import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session;
let org: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "ConnOwner");
  member = await createUser(pool, "ConnMember");
  org = await createOrg(pool, owner, "calendar-connect-org");
  await addMember(pool, org, member, "member");
});

afterAll(async () => {
  await pool.end();
});

async function start(s: Session, provider: string) {
  return asUser(pool, s, async (c) => (await c.query("select public.start_calendar_connection($1, $2) as s", [org, provider])).rows[0].s as string);
}

async function finish(state: string, email: string, token: string) {
  return (await pool.query("select app.finish_calendar_connection($1, $2, $3) as id", [state, email, token])).rows[0].id as string;
}

async function schedule(s: Session, via: string) {
  const startAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const guests = JSON.stringify([{ name: "Jane", email: "jane@example.com" }, { email: "peter@example.co.ke" }]);
  return asUser(pool, s, async (c) => (await c.query(
    "select public.schedule_meeting($1, 'Board prep', $2::timestamptz, 30, $3, null, 'Numbers', null, 'Africa/Nairobi', $4) as id",
    [org, startAt, guests, via],
  )).rows[0].id as string);
}

async function emailsFor(invite: string) {
  return (await pool.query("select kind from public.outbound_emails where related_id = $1 order by kind", [invite])).rows.map((r) => r.kind as string);
}

describe("direct calendar connection", () => {
  it("connects a Google account through a one-time state and keeps the token in the vault", async () => {
    const state = await start(owner, "google");
    expect(state.length).toBeGreaterThanOrEqual(48);
    expect((await pool.query("select app.calendar_oauth_state($1) as p", [state])).rows[0].p).toBe("google");
    await expect(probe(pool, owner, (c) => c.query("select * from public.calendar_oauth_states"))).rejects.toThrow(/permission denied/);
    await expect(probe(pool, owner, (c) => c.query("select app.finish_calendar_connection($1, 'x@y.com', 't')", [state]))).rejects.toThrow(/permission denied/);

    const id = await finish(state, "Dominic@Example.com", "refresh-1");
    const row = (await pool.query("select provider, account_email, host, label, secret_id from public.calendar_feeds where id = $1", [id])).rows[0];
    expect(row).toMatchObject({ provider: "google", account_email: "dominic@example.com", host: "calendar.google.com", label: "dominic@example.com" });
    expect((await pool.query("select decrypted_secret from vault.decrypted_secrets where id = $1", [row.secret_id])).rows[0].decrypted_secret).toBe("refresh-1");
    await expect(finish(state, "dominic@example.com", "again")).rejects.toThrow(/expired/);

    // Connecting the same account again replaces the token instead of adding a second calendar.
    const again = await finish(await start(owner, "google"), "dominic@example.com", "refresh-2");
    expect(again).toBe(id);
    expect((await pool.query("select decrypted_secret from vault.decrypted_secrets where id = $1", [row.secret_id])).rows[0].decrypted_secret).toBe("refresh-2");

    await pool.query("select app.update_calendar_token($1, 'refresh-3')", [id]);
    expect((await pool.query("select decrypted_secret from vault.decrypted_secrets where id = $1", [row.secret_id])).rows[0].decrypted_secret).toBe("refresh-3");

    const mine = await probe(pool, owner, (c) => c.query("select provider, account_email from public.calendar_feeds where id = $1", [id]));
    expect(mine.rows).toEqual([{ provider: "google", account_email: "dominic@example.com" }]);
    const theirs = await probe(pool, member, (c) => c.query("select count(*)::int n from public.calendar_feeds where id = $1", [id]));
    expect(theirs.rows[0].n).toBe(0);

    await pool.query("update public.calendar_feeds set last_attempt_at = null where id = $1", [id]);
    const due = (await pool.query("select id, provider, secret from app.calendar_sources_due(50)")).rows;
    expect(due.find((d) => d.id === id)).toMatchObject({ provider: "google", secret: "refresh-3" });
  });

  it("refuses unknown providers and expired states", async () => {
    await expect(start(owner, "yahoo")).rejects.toThrow(/Google or Microsoft/);
    const state = await start(owner, "microsoft");
    await pool.query("update public.calendar_oauth_states set expires_at = now() - interval '1 minute' where state = $1", [state]);
    expect((await pool.query("select app.calendar_oauth_state($1) as p", [state])).rows[0].p).toBeNull();
    await expect(finish(state, "a@b.com", "t")).rejects.toThrow(/expired/);
  });

  it("sends the invite through the host's calendar, then cancels it there", async () => {
    await expect(schedule(owner, "microsoft")).rejects.toThrow(/Connect your Outlook calendar first/);
    const invite = await schedule(owner, "google");
    expect((await pool.query("select send_via, push_state from public.meeting_invites where id = $1", [invite])).rows[0])
      .toEqual({ send_via: "google", push_state: "pending" });
    expect(await emailsFor(invite)).toEqual([]);
    await expect(probe(pool, owner, (c) => c.query("select external_event_id from public.meeting_invites"))).rejects.toThrow(/permission denied/);

    const due = (await pool.query("select app.meeting_pushes_due(20) as v")).rows[0].v as { id: string; action: string; provider: string; token: string; guests: unknown[] }[];
    const job = due.find((d) => d.id === invite)!;
    expect(job).toMatchObject({ action: "create", provider: "google", token: "refresh-3" });
    expect(job.guests).toHaveLength(2);
    // Not handed out twice while it is being worked.
    expect(((await pool.query("select app.meeting_pushes_due(20) as v")).rows[0].v as { id: string }[]).some((d) => d.id === invite)).toBe(false);

    await pool.query("select app.record_meeting_push($1, true, 'evt-1', 'https://meet.google.com/abc-defg-hij', null)", [invite]);
    const seen = await probe(pool, owner, (c) => c.query("select push_state, online_link, location from public.meeting_invites where id = $1", [invite]));
    expect(seen.rows[0]).toEqual({ push_state: "done", online_link: "https://meet.google.com/abc-defg-hij", location: "https://meet.google.com/abc-defg-hij" });

    await asUser(pool, owner, (c) => c.query("select public.cancel_scheduled_meeting($1)", [invite]));
    const cancel = ((await pool.query("select app.meeting_pushes_due(20) as v")).rows[0].v as { id: string; action: string; event_id: string }[]).find((d) => d.id === invite)!;
    expect(cancel).toMatchObject({ action: "cancel", event_id: "evt-1" });
    await pool.query("select app.record_meeting_push($1, true)", [invite]);
    expect((await pool.query("select status, push_state from public.meeting_invites where id = $1", [invite])).rows[0]).toEqual({ status: "cancelled", push_state: "cancelled" });
    expect(await emailsFor(invite)).toEqual([]);
  });

  it("falls back to the email invite when the calendar refuses", async () => {
    const invite = await schedule(owner, "google");
    await pool.query("select app.record_meeting_push($1, false, null, null, 'Google said no')", [invite]);
    expect((await pool.query("select push_state, push_error from public.meeting_invites where id = $1", [invite])).rows[0]).toEqual({ push_state: "failed", push_error: "Google said no" });
    expect(await emailsFor(invite)).toEqual(["meeting_invite", "meeting_invite", "meeting_invite_host"]);
    // Cancelling a fallback invite uses email too.
    await asUser(pool, owner, (c) => c.query("select public.cancel_scheduled_meeting($1)", [invite]));
    expect((await emailsFor(invite)).filter((k) => k === "meeting_invite_cancelled")).toHaveLength(2);
  });

  it("cancels an event that was created just as the meeting was cancelled", async () => {
    const invite = await schedule(owner, "google");
    await pool.query("select app.meeting_pushes_due(20)");
    await asUser(pool, owner, (c) => c.query("select public.cancel_scheduled_meeting($1)", [invite]));
    await pool.query("select app.record_meeting_push($1, true, 'evt-late', 'https://meet.google.com/x', null)", [invite]);
    const job = ((await pool.query("select app.meeting_pushes_due(20) as v")).rows[0].v as { id: string; action: string; event_id: string }[]).find((d) => d.id === invite)!;
    expect(job).toMatchObject({ action: "cancel", event_id: "evt-late" });
  });
});
