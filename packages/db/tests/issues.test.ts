import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, prova: Session, viewer: Session, outsider: Session;
let org: string, biz: string, other: string, project: string, provaMembership: string, viewerMembership: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "IssOwner");
  prova = await createUser(pool, "IssProva");
  viewer = await createUser(pool, "IssViewer");
  outsider = await createUser(pool, "IssOutsider");
  org = await createOrg(pool, owner, "issues-org");
  biz = await createBusiness(pool, owner, org, "issues-prova");
  other = await createBusiness(pool, owner, org, "issues-other");
  provaMembership = await addMember(pool, org, prova, "member");
  viewerMembership = await addMember(pool, org, viewer, "assistant");
  await pool.query("insert into public.business_members (org_id, business_id, membership_id) values ($1, $2, $3)", [org, biz, provaMembership]);
  await createOrg(pool, outsider, "issues-elsewhere");
  project = await asUser(pool, owner, async (c) =>
    (await c.query("insert into public.projects (org_id, business_id, name) values ($1, $2, 'Website') returning id", [org, biz])).rows[0].id as string);
});

afterAll(async () => {
  await pool.end();
});

async function addIssue(s: Session, fields: Record<string, unknown> = {}) {
  // business_id is deliberately wrong: the trigger must pin the issue to the project's business.
  const cols = ["org_id", "business_id", "project_id", "title", ...Object.keys(fields)];
  const vals = [org, other, project, "Payment page fails", ...Object.values(fields)];
  return asUser(pool, s, async (c) =>
    (await c.query(`insert into public.project_issues (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning id, business_id`, vals)).rows[0] as { id: string; business_id: string });
}

describe("project issues", () => {
  it("lets a business member log issues, and pins them to the project's business", async () => {
    const row = await addIssue(prova, { assignee_name: "Acme Devs", assignee_email: "Help@Acme.example ", assignee_company: "Acme" });
    expect(row.business_id).toBe(biz);
    const r = await pool.query("select assignee_email from public.project_issues where id = $1", [row.id]);
    expect(r.rows[0].assignee_email).toBe("help@acme.example");
  });

  it("hides issues from people outside the business and the organisation", async () => {
    const { id } = await addIssue(owner);
    for (const [s, n] of [[owner, 1], [prova, 1], [viewer, 0], [outsider, 0]] as const) {
      const r = await probe(pool, s, (c) => c.query("select count(*)::int n from public.project_issues where id = $1", [id]));
      expect(r.rows[0].n).toBe(n);
    }
  });

  it("lets a team member assigned to an issue see it, update its status and add updates", async () => {
    const { id } = await addIssue(owner, { assignee_membership_id: viewerMembership });
    await asUser(pool, viewer, async (c) => {
      await c.query("update public.project_issues set status = 'resolved' where id = $1", [id]);
      await c.query("insert into public.project_issue_updates (org_id, issue_id, body) values ($1, $2, 'Fixed the card form')", [org, id]);
    });
    const r = await pool.query("select status, resolved_at from public.project_issues where id = $1", [id]);
    expect(r.rows[0].status).toBe("resolved");
    expect(r.rows[0].resolved_at).not.toBeNull();
    await asUser(pool, owner, (c) => c.query("update public.project_issues set status = 'open' where id = $1", [id]));
    expect((await pool.query("select resolved_at from public.project_issues where id = $1", [id])).rows[0].resolved_at).toBeNull();
  });

  it("refuses an assignee who is both a team member and an outside party", async () => {
    await expect(addIssue(owner, { assignee_membership_id: provaMembership, assignee_name: "Someone" })).rejects.toThrow();
  });

  it("does not let anyone move an issue to another project", async () => {
    const { id } = await addIssue(owner, { assignee_membership_id: viewerMembership });
    await expect(probe(pool, viewer, (c) => c.query("update public.project_issues set project_id = project_id where id = $1", [id]))).rejects.toThrow(/permission denied/);
  });

  it("queues an assignment email only when asked, by someone who can edit the business", async () => {
    const { id } = await addIssue(owner, { assignee_name: "Acme Devs", assignee_email: "help@acme.example" });
    await expect(probe(pool, viewer, (c) => c.query("select app.notify_issue_assignee($1)", [id]))).rejects.toThrow(/not allowed/);
    await asUser(pool, prova, (c) => c.query("select app.notify_issue_assignee($1, 'Please look today')", [id]));
    const r = await pool.query("select kind, to_address, payload->>'note' note from public.outbound_emails where related_id = $1", [id]);
    expect(r.rows).toEqual([{ kind: "issue_assigned", to_address: "help@acme.example", note: "Please look today" }]);
  });
});

describe("logos", () => {
  it("lets admins upload the organisation logo and business editors upload their business logo", async () => {
    const put = (s: Session, path: string) => probe(pool, s, (c) => c.query("insert into storage.objects (bucket_id, name) values ('brand-logos', $1)", [path]));
    await asUser(pool, owner, (c) => c.query("insert into storage.objects (bucket_id, name) values ('brand-logos', $1)", [`${org}/org/logo-1.png`]));
    await asUser(pool, prova, (c) => c.query("insert into storage.objects (bucket_id, name) values ('brand-logos', $1)", [`${org}/business/${biz}/logo-1.png`]));
    await expect(put(prova, `${org}/org/logo-2.png`)).rejects.toThrow();
    await expect(put(prova, `${org}/business/${other}/logo.png`)).rejects.toThrow();
    await expect(put(outsider, `${org}/business/${biz}/x.png`)).rejects.toThrow();
    await expect(put(owner, `not-a-uuid/org/x.png`)).rejects.toThrow();
  });
});
