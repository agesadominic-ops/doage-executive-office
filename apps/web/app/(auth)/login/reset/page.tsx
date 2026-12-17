import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { getSession } from "@/lib/context";
import { setNewPassword } from "../actions";

export const metadata = { title: "Choose a new password" };
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const session = await getSession();
  if (!session) redirect("/login?mode=forgot&error=" + encodeURIComponent("That reset link has expired. Ask for a new one."));
  // A password can only change after the authenticator code, for people who use one.
  if (session.hasMfaFactor && session.aal !== "aal2") redirect(`/mfa?stepup=1&next=${encodeURIComponent("/login/reset")}`);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold text-navy-900">Choose a new password</h1>
        <p className="mt-1 text-sm text-muted">Use at least 12 characters. You will stay signed in on this device.</p>
      </div>
      {params.error ? <Notice tone="error">{params.error}</Notice> : null}
      <form action={setNewPassword} className="space-y-4">
        <Field label="New password" htmlFor="password">
          <PasswordInput id="password" name="password" autoComplete="new-password" minLength={12} required />
        </Field>
        <Field label="Type it again" htmlFor="confirm">
          <PasswordInput id="confirm" name="confirm" autoComplete="new-password" minLength={12} required />
        </Field>
        <Button type="submit" className="w-full" size="lg">Save new password</Button>
      </form>
      <p className="text-center text-sm text-muted">
        <Link className="font-medium text-navy-900 underline" href="/today">Skip for now</Link>
      </p>
    </div>
  );
}
