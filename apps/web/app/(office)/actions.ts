"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { str } from "@/lib/actions";
import { BUSINESS_COOKIE, ORG_COOKIE, requireOffice } from "@/lib/context";

const cookieOptions = { httpOnly: true, sameSite: "lax" as const, secure: true, path: "/", maxAge: 60 * 60 * 24 * 365 };

/** Filters the office to one business, or to the whole portfolio when slug is empty. */
export async function selectBusiness(form: FormData) {
  const office = await requireOffice();
  const slug = str(form, "slug");
  const store = await cookies();
  const back = str(form, "back") || "/today";
  if (!slug) {
    store.delete(BUSINESS_COOKIE);
  } else if (office.businesses.some((b) => b.slug === slug)) {
    store.set(BUSINESS_COOKIE, slug, cookieOptions);
  }
  redirect(back.startsWith("/") && !back.startsWith("//") ? back : "/today");
}

/** Switches to another organisation the user belongs to, and clears the business filter. */
export async function selectOrganisation(form: FormData) {
  const office = await requireOffice();
  const orgId = str(form, "org");
  const store = await cookies();
  if (orgId && office.organisations.some((o) => o.id === orgId)) {
    store.set(ORG_COOKIE, orgId, cookieOptions);
    store.delete(BUSINESS_COOKIE);
  }
  redirect("/today");
}
