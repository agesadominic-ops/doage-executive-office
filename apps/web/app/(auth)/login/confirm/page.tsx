import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { confirmEmailLink } from "../actions";

export const metadata = { title: "Continue" };
export const dynamic = "force-dynamic";

export default async function ConfirmLinkPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const recovery = params.type === "recovery";
  if (!params.token_hash || !params.type) {
    return (
      <div className="space-y-6">
        <Notice tone="error">This link is incomplete. Ask for a new one.</Notice>
        <Link className="font-medium text-navy-900 underline" href="/login?mode=forgot">Reset your password</Link>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold text-navy-900">{recovery ? "Reset your password" : "Continue"}</h1>
        <p className="mt-1 text-sm text-muted">
          {recovery ? "Press the button to choose a new password." : "Press the button to continue."}
        </p>
      </div>
      <form action={confirmEmailLink} className="space-y-4">
        <input type="hidden" name="token_hash" value={params.token_hash} />
        <input type="hidden" name="type" value={params.type} />
        <input type="hidden" name="next" value={params.next ?? ""} />
        <Button type="submit" className="w-full" size="lg">{recovery ? "Choose a new password" : "Continue"}</Button>
      </form>
      {recovery ? (
        <p className="text-center text-sm text-muted">
          The email also has a 6-digit code. <Link className="font-medium text-navy-900 underline" href="/login?mode=code">Use the code instead</Link>
        </p>
      ) : null}
    </div>
  );
}
