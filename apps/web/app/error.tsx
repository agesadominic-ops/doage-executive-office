"use client";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-3xl font-semibold text-navy-900">Something went wrong</h1>
      <p className="max-w-md text-sm text-muted">The error has been recorded{error.digest ? ` (reference ${error.digest})` : ""}. Try again, and contact support if it keeps happening.</p>
      <button onClick={reset} className="rounded-lg bg-navy-900 px-4 py-2 text-sm text-ivory-100">Try again</button>
    </main>
  );
}
