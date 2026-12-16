export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-navy-900 p-12 text-ivory-100 lg:flex">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/doage-logo-horizontal-on-dark.svg" alt="DOAGE Executive Office" className="h-12 w-auto self-start" />
        <div className="max-w-md space-y-4">
          <p className="font-display text-4xl leading-tight">Direct strategy. Approve what matters. Let the office run the rest.</p>
          <p className="text-sm text-muted-dark">A private executive office for DOAGE Holdings Ltd.</p>
        </div>
        <p className="text-xs text-muted-dark">Protected by multi-factor authentication. Every sensitive action is audited.</p>
      </section>
      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/doage-logo-stacked-on-light.svg" alt="DOAGE Executive Office" className="mx-auto mb-8 h-24 lg:hidden" />
          {children}
        </div>
      </section>
    </main>
  );
}
