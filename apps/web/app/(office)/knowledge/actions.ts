"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice, type Office } from "@/lib/context";
import { checkUpload, parseTags, safeFileName } from "@/lib/knowledge";

const uuid = z.string().uuid();
const BACK = "/knowledge";

function businessOrFail(office: Office, id: string | null) {
  if (id && !office.businesses.some((b) => b.id === id)) fail(BACK, "That business was not found.");
  return id;
}

function visibility(form: FormData) {
  return str(form, "visibility") === "private" ? "private" : "shared";
}

export async function uploadDocument(form: FormData) {
  const office = await requireOffice();
  const file = form.get("file");
  if (!(file instanceof File)) fail(BACK, "Choose a file to upload.");
  const check = checkUpload(file.name, file.size);
  if (!check.ok) fail(BACK, check.error);
  const businessId = businessOrFail(office, optional(form, "business_id"));
  const fileName = safeFileName(file.name);
  const title = str(form, "title") || file.name.replace(/\.[^.]*$/, "");
  if (title.length > 300) fail(BACK, "The title is too long.");
  const description = optional(form, "description");
  if (description && description.length > 5000) fail(BACK, "The description is too long.");

  const id = randomUUID();
  const storagePath = `${office.org.id}/${id}/${fileName}`;
  const contentText = check.isText ? (await file.text()).slice(0, 200000) : null;

  // The row comes first: storage only accepts a file whose document row the uploader created.
  const { error } = await office.supabase.from("documents").insert({
    id,
    org_id: office.org.id,
    business_id: businessId,
    title,
    description,
    file_name: fileName,
    mime: check.mime,
    size_bytes: file.size,
    storage_path: storagePath,
    content_text: contentText,
    tags: parseTags(str(form, "tags")),
    visibility: visibility(form),
  });
  if (error) fail(BACK, explain(error));

  const upload = await office.supabase.storage.from("knowledge").upload(storagePath, file, { contentType: check.mime, upsert: false });
  if (upload.error) {
    await office.supabase.from("documents").delete().eq("id", id);
    fail(BACK, `The upload failed: ${upload.error.message}`);
  }
  revalidatePath(BACK);
  done(BACK, "Document added.");
}

export async function deleteDocument(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(BACK, "That document was not found.");
  const { data: doc } = await office.supabase.from("documents").select("storage_path").eq("id", id.data).maybeSingle<{ storage_path: string }>();
  if (!doc) fail(BACK, "That document was not found.");
  // Remove the file first, so a failure never leaves a file without its record.
  const removed = await office.supabase.storage.from("knowledge").remove([doc.storage_path]);
  if (removed.error) fail(BACK, explain(removed.error));
  const { error, count } = await office.supabase.from("documents").delete({ count: "exact" }).eq("id", id.data);
  if (error || count === 0) fail(BACK, error ? explain(error) : "You do not have permission to delete that document.");
  revalidatePath(BACK);
  done(BACK, "Document deleted.");
}

const itemSchema = z.object({
  title: z.string().min(2, "Give it a title.").max(300),
  body: z.string().min(1, "Write the knowledge down.").max(20000, "That is too long."),
  business_id: uuid.nullable(),
});

export async function addKnowledge(form: FormData) {
  const office = await requireOffice();
  const parsed = itemSchema.safeParse({ title: str(form, "title"), body: str(form, "body"), business_id: optional(form, "business_id") });
  if (!parsed.success) fail(BACK, parsed.error.issues[0]?.message ?? "Check the form.");
  businessOrFail(office, parsed.data.business_id);
  const { error } = await office.supabase.from("knowledge_items").insert({
    ...parsed.data,
    org_id: office.org.id,
    tags: parseTags(str(form, "tags")),
    visibility: visibility(form),
    author_id: office.user.id,
  });
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  done(BACK, "Knowledge saved.");
}

export async function updateKnowledge(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  const parsed = itemSchema.safeParse({ title: str(form, "title"), body: str(form, "body"), business_id: optional(form, "business_id") });
  if (!id.success) fail(BACK, "That item was not found.");
  if (!parsed.success) fail(BACK, parsed.error.issues[0]?.message ?? "Check the form.");
  businessOrFail(office, parsed.data.business_id);
  const { error, count } = await office.supabase
    .from("knowledge_items")
    .update({ ...parsed.data, tags: parseTags(str(form, "tags")), visibility: visibility(form) }, { count: "exact" })
    .eq("id", id.data);
  if (error || count === 0) fail(BACK, error ? explain(error) : "You do not have permission to change that item.");
  revalidatePath(BACK);
  done(BACK, "Knowledge saved.");
}

export async function deleteKnowledge(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(BACK, "That item was not found.");
  const { error, count } = await office.supabase.from("knowledge_items").delete({ count: "exact" }).eq("id", id.data);
  if (error || count === 0) fail(BACK, error ? explain(error) : "You do not have permission to delete that item.");
  revalidatePath(BACK);
  done(BACK, "Knowledge deleted.");
}
