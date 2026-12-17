import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session, outsider: Session;
let org: string;

async function addDocument(s: Session, visibility = "shared") {
  const id = randomUUID();
  await asUser(pool, s, (c) => c.query(
    `insert into public.documents (id, org_id, title, file_name, mime, size_bytes, storage_path, visibility)
     values ($1, $2, 'Board pack', 'pack.pdf', 'application/pdf', 10, $3, $4)`,
    [id, org, `${org}/${id}/pack.pdf`, visibility]));
  return id;
}

function log(s: Session, doc: string, action = "download") {
  return asUser(pool, s, async (c) => (await c.query(
    "select public.log_document_access($1, $2, '41.90.1.2', 'Android phone, Chrome', 'Mozilla/5.0', 'Nairobi', '30', 'KE', true) as email",
    [doc, action])).rows[0].email as string);
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "DocOwner");
  member = await createUser(pool, "DocMember");
  outsider = await createUser(pool, "DocOutsider");
  org = await createOrg(pool, owner, "doc-access-org");
  await createOrg(pool, outsider, "doc-access-other");
  await addMember(pool, org, member, "member");
});

afterAll(async () => {
  await pool.end();
});

describe("document access log", () => {
  it("records who opened a document, shown to the uploader but not to other members", async () => {
    const doc = await addDocument(owner);
    expect(await log(member, doc)).toBe(member.email);
    await log(owner, doc, "view");
    const seen = await probe(pool, owner, (c) => c.query("select email, action, ip, city, country, watermarked from public.document_access_log where document_id = $1 order by created_at", [doc]));
    expect(seen.rows).toEqual([
      { email: member.email, action: "download", ip: "41.90.1.2", city: "Nairobi", country: "KE", watermarked: true },
      { email: owner.email, action: "view", ip: "41.90.1.2", city: "Nairobi", country: "KE", watermarked: true },
    ]);
    const theirs = await probe(pool, member, (c) => c.query("select count(*)::int n from public.document_access_log where document_id = $1", [doc]));
    expect(theirs.rows[0].n).toBe(0);
    await expect(probe(pool, member, (c) => c.query("insert into public.document_access_log (org_id, document_title, action) values ($1, 'x', 'view')", [org]))).rejects.toThrow(/permission denied/);
  });

  it("refuses documents the person cannot see", async () => {
    const doc = await addDocument(owner, "private");
    await expect(log(member, doc)).rejects.toThrow(/Not found/);
    await expect(log(outsider, doc)).rejects.toThrow(/Not found/);
  });

  it("keeps the log after the document is deleted", async () => {
    const doc = await addDocument(owner);
    await log(member, doc);
    await pool.query("delete from public.documents where id = $1", [doc]);
    const kept = (await pool.query("select document_id, document_title from public.document_access_log where email = $1 and document_title = 'Board pack' and document_id is null", [member.email])).rows;
    expect(kept.length).toBeGreaterThan(0);
  });
});
