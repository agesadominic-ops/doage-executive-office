import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session, viewer: Session, outsider: Session;
let org: string, bizA: string, bizB: string;

async function addDocument(s: Session, values: { business?: string | null; title: string; visibility?: string; content?: string }) {
  const id = randomUUID();
  const path = `${org}/${id}/notes.txt`;
  await asUser(pool, s, (c) => c.query(
    `insert into public.documents (id, org_id, business_id, title, file_name, mime, size_bytes, storage_path, content_text, visibility)
     values ($1, $2, $3, $4, 'notes.txt', 'text/plain', 10, $5, $6, $7)`,
    [id, org, values.business ?? null, values.title, path, values.content ?? null, values.visibility ?? "shared"]));
  return { id, path };
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "KnowOwner");
  member = await createUser(pool, "KnowMember");
  viewer = await createUser(pool, "KnowViewer");
  outsider = await createUser(pool, "KnowOutsider");
  org = await createOrg(pool, owner, "know-org");
  await createOrg(pool, outsider, "know-other");
  bizA = await createBusiness(pool, owner, org, "know-a");
  bizB = await createBusiness(pool, owner, org, "know-b");
  const memberMs = await addMember(pool, org, member, "member");
  const viewerMs = await addMember(pool, org, viewer, "viewer");
  await pool.query("insert into public.business_members (org_id, business_id, membership_id) values ($1, $2, $3), ($1, $2, $4)", [org, bizA, memberMs, viewerMs]);
});

afterAll(async () => {
  await pool.end();
});

describe("knowledge centre", () => {
  it("finds documents and knowledge by full-text search within what each person may see", async () => {
    await addDocument(owner, { business: bizB, title: "Devicera distribution agreement", content: "Exclusivity for Kenya and Uganda, renewal every two years." });
    await addDocument(member, { business: bizA, title: "Prova pricing memo", content: "Statutory payroll pricing tiers." });
    await asUser(pool, owner, (c) => c.query(
      "insert into public.knowledge_items (org_id, title, body, tags) values ($1, 'How we price advisory work', 'Day rates and retainers for exclusivity clients.', '{pricing}')", [org]));

    const search = (s: Session, q: string) => probe(pool, s, (c) => c.query(
      `select title from public.documents where search @@ websearch_to_tsquery('english', $1)
       union all select title from public.knowledge_items where search @@ websearch_to_tsquery('english', $1) order by 1`, [q]));

    expect((await search(owner, "exclusivity")).rows.map((r) => r.title)).toEqual(["Devicera distribution agreement", "How we price advisory work"]);
    // The member only sees business A and organisation-wide knowledge.
    expect((await search(member, "exclusivity")).rows.map((r) => r.title)).toEqual(["How we price advisory work"]);
    expect((await search(member, "payroll pricing")).rows.map((r) => r.title)).toEqual(["Prova pricing memo"]);
    expect((await search(outsider, "exclusivity")).rows).toEqual([]);
  });

  it("keeps private documents to their uploader", async () => {
    await addDocument(member, { title: "My CV notes", visibility: "private" });
    const ownerSees = await probe(pool, owner, (c) => c.query("select count(*)::int n from public.documents where title = 'My CV notes'"));
    expect(ownerSees.rows[0].n).toBe(0);
    const memberSees = await probe(pool, member, (c) => c.query("select count(*)::int n from public.documents where title = 'My CV notes'"));
    expect(memberSees.rows[0].n).toBe(1);
  });

  it("lets viewers read but not add to their business, and nobody add to another's", async () => {
    await expect(addDocument(viewer, { business: bizA, title: "Viewer upload" })).rejects.toThrow(/row-level security/);
    await expect(addDocument(member, { business: bizB, title: "Wrong business" })).rejects.toThrow(/row-level security/);
    const viewerDocs = await probe(pool, viewer, (c) => c.query("select title from public.documents"));
    expect(viewerDocs.rows.map((r) => r.title)).toEqual(["Prova pricing memo"]);
    const upd = await probe(pool, viewer, (c) => c.query("update public.documents set title = 'x' returning id"));
    expect(upd.rowCount).toBe(0);
  });

  it("refuses storage paths that do not match the document", async () => {
    await expect(asUser(pool, owner, (c) => c.query(
      `insert into public.documents (org_id, title, file_name, mime, size_bytes, storage_path) values ($1, 'Bad', 'a.txt', 'text/plain', 1, 'elsewhere/a.txt')`, [org])))
      .rejects.toThrow(/check constraint/);
  });

  it("serves files only through a visible document and accepts uploads only for your own document", async () => {
    const doc = await addDocument(member, { business: bizA, title: "Board pack" });
    // Uploading to your own document's path works; to any other path it does not.
    await asUser(pool, member, (c) => c.query("insert into storage.objects (bucket_id, name, owner) values ('knowledge', $1, $2)", [doc.path, member.userId]));
    await expect(probe(pool, member, (c) => c.query("insert into storage.objects (bucket_id, name) values ('knowledge', $1)", [`${org}/${randomUUID()}/x.txt`])))
      .rejects.toThrow(/row-level security/);
    await expect(probe(pool, viewer, (c) => c.query("insert into storage.objects (bucket_id, name) values ('knowledge', $1)", [doc.path])))
      .rejects.toThrow(/row-level security|duplicate key/);
    const read = async (s: Session) => (await probe(pool, s, (c) => c.query("select count(*)::int n from storage.objects where name = $1", [doc.path]))).rows[0].n;
    expect(await read(viewer)).toBe(1);
    expect(await read(owner)).toBe(1);
    expect(await read(outsider)).toBe(0);
    const del = await probe(pool, viewer, (c) => c.query("delete from storage.objects where name = $1 returning id", [doc.path]));
    expect(del.rowCount).toBe(0);
  });

  it("lets only the review write AI knowledge and document summaries", async () => {
    await expect(probe(pool, owner, (c) => c.query(
      "insert into public.knowledge_items (org_id, title, body, author_type, author_id) values ($1, 'Fake', 'x', 'ai', $2)", [org, owner.userId])))
      .rejects.toThrow(/permission denied|row-level security/);
    await expect(probe(pool, owner, (c) => c.query("select app.add_ai_knowledge($1, null, 't', 'b', null, null)", [org])))
      .rejects.toThrow(/permission denied/);
    const id = (await pool.query("select app.add_ai_knowledge($1, $2, 'Samsung terms', 'Screen Shield pilot runs to March.', '{devicera}', '[]') as id", [org, bizA])).rows[0].id;
    const seen = await probe(pool, member, (c) => c.query("select author_type from public.knowledge_items where id = $1", [id]));
    expect(seen.rows).toEqual([{ author_type: "ai" }]);
  });
});
