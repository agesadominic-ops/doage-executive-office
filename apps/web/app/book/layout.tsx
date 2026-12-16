export const metadata = { robots: { index: false, follow: false } };

/** Public booking pages: a plain, branded frame with no office navigation. */
export default function BookLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-ivory-100">
      <header className="border-b border-line bg-navy-900 px-4 py-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/doage-logo-horizontal-on-dark.svg" alt="DOAGE" className="mx-auto h-8 w-auto" />
      </header>
      <main className="mx-auto w-full max-w-2xl px-4 py-8">{children}</main>
    </div>
  );
}
