import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { MyInvitations, type MyInvitation } from "@/components/office/my-invitations";
import { getSession } from "@/lib/context";
import { signOut } from "../login/actions";
import { createOrganisation } from "./actions";

export const metadata = { title: "Set up your organisation" };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const session = await getSession();
  if (!session) redirect("/login");
  const { count } = await session.supabase.from("memberships").select("id", { count: "exact", head: true }).eq("user_id", session.user.id).eq("status", "active");
  if ((count ?? 0) > 0) redirect("/today");
  const { data: invited } = await session.supabase.rpc("my_invitations");
  const invitations = (invited ?? []) as MyInvitation[];

  if (invitations.length > 0) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-semibold text-navy-900">You have been invited</h1>
          <p className="mt-1 text-sm text-muted">Signed in as {session.user.email}. Join below to open your office.</p>
        </div>
        {params.error ? <Notice tone="error">{params.error}</Notice> : null}
        <MyInvitations invitations={invitations} back="/onboarding" />
        <form action={signOut}>
          <Button type="submit" variant="ghost" className="w-full">Sign out</Button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold text-navy-900">Set up your organisation</h1>
        <p className="mt-1 text-sm text-muted">
          Signed in as {session.user.email}. If someone invited you, sign in with the email address the invitation was sent to.
        </p>
      </div>
      {params.error ? <Notice tone="error">{params.error}</Notice> : null}
      <form action={createOrganisation} className="space-y-4">
        <Field label="Organisation name" htmlFor="name">
          <Input id="name" name="name" placeholder="e.g. DOAGE Holdings Ltd" required minLength={2} maxLength={120} />
        </Field>
        <Field label="Short name for links" htmlFor="slug" hint="Lower-case letters, numbers and dashes. Leave blank to use the name.">
          <Input id="slug" name="slug" pattern="[a-z0-9][a-z0-9-]{1,62}" />
        </Field>
        <Button type="submit" className="w-full" size="lg">Create organisation</Button>
      </form>
      <form action={signOut}>
        <Button type="submit" variant="ghost" className="w-full">Sign out</Button>
      </form>
    </div>
  );
}
