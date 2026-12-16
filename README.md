# DOAGE Executive Office

An AI-powered executive office, chief of staff and business management platform, built by DOAGE Holdings Ltd as a multi-tenant SaaS product. DOAGE Holdings is the first tenant.

The design pack (product requirements, architecture, schema, multi-tenancy, permissions, integrations, agent orchestration, journeys, roadmap, testing and security) is kept as a separate document; `docs/` holds the engineering notes and phase reports.

## Repository layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js app (App Router, TypeScript, Tailwind). UI, server actions, auth, PWA. |
| `apps/worker` | Background worker (graphile-worker on Postgres). Sends invitation emails now; mail sync, AI analysis and agents later. |
| `packages/db` | SQL migrations, Row Level Security, seed data and database tests. |
| `packages/core` | Shared domain logic: permission catalogue, roles, agenda rules. |
| `docs/` | Setup guide and phase reports. |

## Quick start (local)

Requirements: Node 22, pnpm 10, PostgreSQL 16 for the database tests, and a Supabase project for running the app.

```bash
pnpm install
pnpm test                       # unit tests
TEST_ADMIN_DATABASE_URL=postgres://postgres@localhost:5432/postgres pnpm db:test   # RLS and cross-tenant tests
cp apps/web/.env.example apps/web/.env.local   # then fill in your Supabase URL and anon key
pnpm dev
```

See [docs/setup.md](docs/setup.md) for the full Supabase, Vercel and worker setup, and [docs/phase-1-report.md](docs/phase-1-report.md) for what Phase 1 delivers.

## Security rules for contributors

- Never commit credentials. `.env*` files are ignored; CI runs gitleaks.
- Every new table gets `org_id`, RLS enabled, policies built from the `app.*` helpers, and a test in `packages/db/tests`.
- The browser only ever receives the Supabase anon key. Service-role keys and SMTP or API secrets stay on the server and worker.
- AI features may draft and recommend; approving, sending consequential mail, committing money and signing stay human actions.
