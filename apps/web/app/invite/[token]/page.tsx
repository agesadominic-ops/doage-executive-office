import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { invitedTo } from "@/components/office/my-invitations";
import { getSession } from "@/lib/context";
import { createClient } from "@/lib/supabase/server";
import { acceptInvitation } from "./actions";

export const metadata = { title: "Accept invitation" };

export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params;
  const query = await searchParams;
  const session = await getSession();
  const here = `/invite/${encodeURIComponent(token)}`;
  const supabase = session?.supabase ?? (await createClient());
  const { data: previewRows } = /^[0-9a-f]{64}$/.test(token) ? await supabase.rpc("invitation_preview", { p_token: token }) : { data: null };
  const preview = ((previewRows ?? []) as { organisation: string; businesses: string[]; invited_by: string }[])[0];
  const target = preview ? invitedTo(preview) : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-ivory-50 px-6">
      <div className="w-full max-w-sm space-y-6 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/doage-logo-stacked-on-light.svg" alt="DOAGE Executive Office" className="mx-auto h-24" />
        <h1 className="text-3xl font-semibold text-navy-900">{target ? `Join ${target}` : "You have been invited"}</h1>
        {preview ? <p className="text-sm text-muted">{preview.invited_by} invited you.</p> : null}
        {query.error ? <Notice tone="error">{query.error}</Notice> : null}
        {session ? (
          <form action={acceptInvitation} className="space-y-3">
            <input type="hidden" name="token" value={token} />
            <p className="text-sm text-muted">Accept as {session.user.email}. The invitation only works for the address it was sent to.</p>
            <Button type="submit" size="lg" className="w-full">{target ? `Join ${target}` : "Accept invitation"}</Button>
          </form>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted">New here? Create your password with the email address the invitation was sent to. You will join straight away, without setting up a company.</p>
            <Link href={`/login?mode=signup&next=${encodeURIComponent(here)}`} className="block">
              <Button size="lg" className="w-full">Create my password</Button>
            </Link>
            <Link href={`/login?next=${encodeURIComponent(here)}`} className="block text-sm text-navy-900 underline">
              I already have an account
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
