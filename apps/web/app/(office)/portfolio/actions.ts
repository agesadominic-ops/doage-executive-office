"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { slugify } from "@doage/core";
import { explain, fail, str } from "@/lib/actions";
import { requireOffice, requirePermission } from "@/lib/context";

export async function createBusiness(form: FormData) {
  const office = await requireOffice();
  requirePermission(office, "business.create", "/portfolio");
  const parsed = z
    .object({ name: z.string().min(2).max(120), sector: z.string().max(120), description: z.string().max(2000), focus: z.string().max(2000) })
    .safeParse({ name: str(form, "name"), sector: str(form, "sector"), description: str(form, "description"), focus: str(form, "focus") });
  if (!parsed.success) fail("/portfolio", "Enter a business name of at least 2 characters.");
  const slug = slugify(str(form, "slug") || parsed.data.name);
  if (!slug) fail("/portfolio", "Choose a name with letters or numbers.");
  const { error } = await office.supabase.from("businesses").insert({
    org_id: office.org.id,
    name: parsed.data.name,
    slug,
    sector: parsed.data.sector || null,
    description: parsed.data.description || null,
    focus_areas: parsed.data.focus.split(/\n|,/).map((s) => s.trim()).filter(Boolean),
    created_by: office.user.id,
  });
  if (error) fail("/portfolio", explain(error));
  revalidatePath("/", "layout");
  redirect(`/businesses/${slug}?notice=${encodeURIComponent("Business created.")}`);
}
