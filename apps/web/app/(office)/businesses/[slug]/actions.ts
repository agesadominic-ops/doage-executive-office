"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { storeLogo } from "@/lib/logo-upload";
import { ENTITIES, formValues, isEntityKey, schemaFor, type EntitySpec } from "@/lib/portfolio";

async function scope(form: FormData) {
  const office = await requireOffice();
  const slug = str(form, "business");
  const business = office.businesses.find((b) => b.slug === slug);
  if (!business) fail("/portfolio", "That business was not found.");
  const entity = str(form, "entity");
  if (!isEntityKey(entity)) fail(`/businesses/${slug}`, "Unknown record type.");
  const spec = ENTITIES[entity] as EntitySpec;
  return { office, business, spec, back: `/businesses/${slug}?tab=${entity}` };
}

export async function addRecord(form: FormData) {
  const { office, business, spec, back } = await scope(form);
  const parsed = schemaFor(spec).safeParse(formValues(spec, form));
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  const row: Record<string, unknown> = { ...parsed.data, org_id: office.org.id, business_id: business.id };
  if (spec.key !== "kpis") row.created_by = office.user.id;
  const { error } = await office.supabase.from(spec.table).insert(row);
  if (error) fail(back, explain(error));
  revalidatePath(`/businesses/${business.slug}`);
  done(back, `${spec.label} added.`);
}

export async function changeState(form: FormData) {
  const { office, business, spec, back } = await scope(form);
  const field = spec.fields.find((f) => f.name === spec.stateField);
  const value = str(form, "value");
  if (!field?.options?.includes(value)) fail(back, "That value is not allowed.");
  const id = z.string().uuid().safeParse(str(form, "id"));
  if (!id.success) fail(back, "Record not found.");
  const { error, count } = await office.supabase
    .from(spec.table)
    .update({ [field.name]: value }, { count: "exact" })
    .eq("id", id.data)
    .eq("business_id", business.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to change that record.");
  revalidatePath(`/businesses/${business.slug}`);
  done(back, `${spec.label} updated.`);
}

export async function deleteRecord(form: FormData) {
  const { office, business, spec, back } = await scope(form);
  const id = z.string().uuid().safeParse(str(form, "id"));
  if (!id.success) fail(back, "Record not found.");
  const { error, count } = await office.supabase.from(spec.table).delete({ count: "exact" }).eq("id", id.data).eq("business_id", business.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to delete that record.");
  revalidatePath(`/businesses/${business.slug}`);
  done(back, `${spec.label} deleted.`);
}

export async function addKpiValue(form: FormData) {
  const office = await requireOffice();
  const slug = str(form, "business");
  const business = office.businesses.find((b) => b.slug === slug);
  if (!business) fail("/portfolio", "That business was not found.");
  const back = `/businesses/${slug}?tab=kpis`;
  const parsed = z
    .object({ kpi_id: z.string().uuid(), period: z.string().regex(/^\d{4}-\d{2}$/, "Choose a month"), value: z.coerce.number().refine(Number.isFinite, "Enter a number") })
    .safeParse({ kpi_id: str(form, "kpi_id"), period: str(form, "period"), value: str(form, "value") });
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  const { error } = await office.supabase.from("kpi_values").upsert(
    { org_id: office.org.id, business_id: business.id, kpi_id: parsed.data.kpi_id, period: `${parsed.data.period}-01`, value: parsed.data.value, created_by: office.user.id },
    { onConflict: "kpi_id,period" },
  );
  if (error) fail(back, explain(error));
  revalidatePath(`/businesses/${slug}`);
  done(back, "KPI value recorded.");
}

export async function uploadBusinessLogo(form: FormData) {
  const office = await requireOffice();
  const business = office.businesses.find((b) => b.slug === str(form, "business"));
  if (!business) fail("/portfolio", "That business was not found.");
  const back = `/businesses/${business.slug}`;
  const stored = await storeLogo(office, form, { kind: "business", id: business.id });
  if ("error" in stored) fail(back, stored.error);
  const { error, count } = await office.supabase.from("businesses").update({ settings: { ...(business.settings ?? {}), logo_url: stored.url } }, { count: "exact" }).eq("id", business.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to change this logo.");
  revalidatePath("/", "layout");
  done(back, "Logo updated.");
}

export async function removeBusinessLogo(form: FormData) {
  const office = await requireOffice();
  const business = office.businesses.find((b) => b.slug === str(form, "business"));
  if (!business) fail("/portfolio", "That business was not found.");
  const back = `/businesses/${business.slug}`;
  const { error, count } = await office.supabase.from("businesses").update({ settings: { ...(business.settings ?? {}), logo_url: null } }, { count: "exact" }).eq("id", business.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to change this logo.");
  revalidatePath("/", "layout");
  done(back, "Logo removed.");
}

/** Name, sector, focus areas and status of a business. The link (slug) stays the same so old links keep working. */
export async function updateBusinessDetails(form: FormData) {
  const office = await requireOffice();
  const business = office.businesses.find((b) => b.slug === str(form, "business"));
  if (!business) fail("/portfolio", "That business was not found.");
  const back = `/businesses/${business.slug}`;
  const parsed = z.object({
    name: z.string().trim().min(2, "Enter a name of at least 2 characters.").max(120),
    sector: z.string().trim().max(120),
    focus: z.string().max(1000),
    status: z.enum(["active", "paused"]),
  }).safeParse({ name: str(form, "name"), sector: str(form, "sector"), focus: str(form, "focus"), status: str(form, "status") || "active" });
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  const focus = parsed.data.focus.split(/[\n,]/).map((s) => s.trim()).filter(Boolean).slice(0, 20);
  const { error, count } = await office.supabase.from("businesses")
    .update({ name: parsed.data.name, sector: parsed.data.sector || null, focus_areas: focus, status: parsed.data.status }, { count: "exact" })
    .eq("id", business.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to change this business.");
  revalidatePath("/", "layout");
  done(back, "Business details saved.");
}
