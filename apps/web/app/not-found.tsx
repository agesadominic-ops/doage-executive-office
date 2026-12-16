import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-3xl font-semibold text-navy-900">Not found</h1>
      <p className="text-sm text-muted">That page does not exist, or you do not have access to it.</p>
      <Link href="/today" className="text-sm underline">Back to Today</Link>
    </main>
  );
}
