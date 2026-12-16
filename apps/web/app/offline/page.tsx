export const metadata = { title: "Offline" };

export default function Offline() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-navy-900 px-6 text-center text-ivory-100">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/doage-logo-stacked-on-dark.svg" alt="DOAGE Executive Office" className="h-32" />
      <p className="max-w-sm text-sm text-muted-dark">You are offline. Your office will load again when the connection returns.</p>
    </main>
  );
}
