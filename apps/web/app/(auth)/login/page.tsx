import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { oauthProviders } from "@/lib/env";
import { requestPasswordReset, signIn, signInWithProvider, signUp } from "./actions";

export const metadata = { title: "Sign in" };

const PROVIDER_LABELS = { google: "Continue with Google", azure: "Continue with Microsoft" } as const;

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const signup = params.mode === "signup";
  const next = params.next ?? "/today";
  const providers = oauthProviders();

  if (params.mode === "forgot") {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-semibold text-navy-900">Reset your password</h1>
          <p className="mt-1 text-sm text-muted">Enter the email you sign in with and we will send you a link to choose a new password.</p>
        </div>
        {params.error ? <Notice tone="error">{params.error}</Notice> : null}
        <form action={requestPasswordReset} className="space-y-4">
          <Field label="Email" htmlFor="email">
            <Input id="email" name="email" type="email" autoComplete="email" required />
          </Field>
          <Button type="submit" className="w-full" size="lg">Send reset link</Button>
        </form>
        <p className="text-center text-sm text-muted">
          Remembered it? <Link className="font-medium text-navy-900 underline" href="/login">Back to sign in</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold text-navy-900">{signup ? "Create your account" : "Sign in"}</h1>
        <p className="mt-1 text-sm text-muted">{signup ? "You will set up two-factor authentication next." : "Welcome back to your executive office."}</p>
      </div>
      {params.error ? <Notice tone="error">{params.error}</Notice> : null}
      {params.notice ? <Notice tone="success">{params.notice}</Notice> : null}

      <form action={signup ? signUp : signIn} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        {signup ? (
          <Field label="Full name" htmlFor="full_name">
            <Input id="full_name" name="full_name" autoComplete="name" required />
          </Field>
        ) : null}
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label="Password" htmlFor="password" hint={signup ? "At least 12 characters." : undefined}>
          <Input id="password" name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} minLength={12} required />
        </Field>
        {signup ? null : (
          <p className="-mt-2 text-right text-sm">
            <Link className="font-medium text-navy-900 underline" href="/login?mode=forgot">Forgot password?</Link>
          </p>
        )}
        <Button type="submit" className="w-full" size="lg">
          {signup ? "Create account" : "Sign in"}
        </Button>
      </form>

      {providers.length > 0 ? (
        <div className="space-y-2">
          {providers.map((p) => (
            <form key={p} action={signInWithProvider}>
              <input type="hidden" name="provider" value={p} />
              <input type="hidden" name="next" value={next} />
              <Button type="submit" variant="outline" className="w-full">
                {PROVIDER_LABELS[p]}
              </Button>
            </form>
          ))}
        </div>
      ) : null}

      <p className="text-center text-sm text-muted">
        {signup ? (
          <>Already have an account? <Link className="font-medium text-navy-900 underline" href="/login">Sign in</Link></>
        ) : (
          <>New here? <Link className="font-medium text-navy-900 underline" href="/login?mode=signup">Create an account</Link></>
        )}
      </p>
    </div>
  );
}
