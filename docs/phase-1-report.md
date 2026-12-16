# Phase 1 report: Foundation

Phase 1 delivers a working, multi-tenant foundation: sign-in with enforced two-factor authentication, DOAGE Holdings as the first tenant with its four businesses, a Business Portfolio Office, a live management agenda, team and permission management with scoped grants, an append-only audit trail, and a background job queue proven with a real email job.

## Features completed

- **Branding.** The Sovereign logo, favicon and PWA icons from `public/brand`, navy/gold/ivory theme, Cormorant Garamond headings with Montserrat text.
- **Authentication.** Email and password sign-up with email confirmation; optional Google and Microsoft sign-in (shown only when enabled); TOTP enrolment and verification; owners, admins and executives are blocked from all data until they verify a code; step-up re-verification (within 10 minutes) before inviting people or changing roles and access; sign out everywhere.
- **Multi-tenant foundation.** Organisations, memberships, system roles, onboarding that creates an organisation with the creator as owner, plans and entitlements with no prices, and plan limits enforced in the database (for example Starter allows one business).
- **Executive dashboard (Today).** Overdue, due-today and owned actions, a focus list, and a set-up checklist.
- **Live management agenda.** Actions with owner (team member or outside person), deadline, priority, business or personal scope; overdue and "needs owner or deadline" flags; inline status changes.
- **Business Portfolio Office.** Consolidated portfolio view (pipeline by currency, high risks, overdue actions per business) and a business switcher that filters the whole office. Each business has an overview plus contacts, projects, sales pipeline, partnerships, KPIs with monthly values against target, and a risk register. New businesses are added from the UI with no code changes.
- **User and permission management.** Invitations by email with role, business membership and per-business view or edit grants; change role, suspend, restore and remove; per-business access editor; invitation delivery status.
- **Audit log viewer.** Readable by holders of `audit.read`.
- **PWA.** Manifest, icons, and a service worker that caches only brand assets and an offline page, never business data.

## Database changes

Migrations in `packages/db/migrations`:

| File | Contents |
| --- | --- |
| `0001_foundation.sql` | UUIDv7 keys; plans and entitlements; organisations; profiles (auto-created from Supabase Auth); permissions; roles; memberships; businesses; business members; access grants; invitations (hashed tokens); append-only audit events; usage events |
| `0002_portfolio.sql` | Contacts, projects, deals, partnerships, KPIs and KPI values, risks, action items; composite `(org_id, business_id)` foreign keys so a row cannot point at another tenant's business |
| `0003_access_control.sql` | `app.*` permission helpers with MFA (aal2) enforcement; RLS on every table; audit triggers on administrative tables; column-level update grants |
| `0004_workflows.sql` | Owner-role guard; `create_organisation`, `create_invitation` (enqueues the email job), `accept_invitation`, `entitlement` RPCs |
| `0005_reference_data.sql` | Permission catalogue, six system roles, five plans with placeholder limits, business-limit trigger |
| `0006_ui_helpers.sql` | `can_edit_business_ui` for showing edit controls |
| `0007_worker_role.sql` | `doage_worker` role with no RLS bypass and access only to the queue and named functions |

`scripts/seed.mjs` seeds DOAGE Holdings Ltd (internal unlimited plan) with DOAGE Holdings / DOAGE Advisory, Prova Help, Devicera and StirUp DMS and their focus areas, and links the owner by email.

## Integrations implemented

- **Supabase Auth** (email, TOTP MFA, optional Google and Microsoft OAuth).
- **SMTP** through the worker for invitation emails, with retries (8 attempts, exponential backoff) and per-attempt delivery status. Any SMTP mailbox works, including DOAGE's cPanel accounts.
- **graphile-worker** queue in the same Postgres database.

No mail, calendar or AI provider is connected yet; those start in Phase 2.

## Security considerations

- Tenant and per-business isolation is enforced by RLS in Postgres, not only in application code. Helpers are `SECURITY DEFINER` with an empty `search_path`.
- Roles that can see the whole organisation require an MFA-verified session at the database level, not only in the UI.
- Only owners can create or remove owners; nobody can change their own membership; tenants cannot change their own plan or status (column grants).
- Invitation tokens are 244-bit random values stored only as SHA-256 hashes; acceptance requires the invited email address and works once.
- The web app never uses the service-role key. The worker uses a dedicated role with no RLS bypass.
- Audit events cannot be updated or deleted, even by the database owner.
- Security headers (HSTS, frame denial, no-sniff, referrer and permissions policies); open-redirect checks on every `next` parameter.
- CI runs gitleaks to block committed secrets.

## Tests performed

| Suite | Result |
| --- | --- |
| Database, RLS and cross-tenant (`packages/db`, run as real `authenticated` users against Postgres 16) | 28 passed |
| Permission matrix: app copy of roles equals the database | included above |
| Core domain logic (`packages/core`) | 8 passed |
| Web validation logic (`apps/web`) | 5 passed |
| Worker task (`apps/worker`) | 4 passed |
| End to end: invitation created as an owner, worker (as `doage_worker`) delivered it to a local SMTP server after failed attempts were recorded and retried | passed (manual run) |
| Type check, lint, production build of the web app | passed |

The database tests cover: RLS enabled on every table, no anon access, owners see only their tenant, outsiders see nothing, cross-tenant writes blocked, per-business member and viewer rights, assistant grants and grant expiry, MFA enforcement, owner-role escalation, self-modification, plan changes, invitation flow end to end, audit immutability, private agenda items and plan limits.

## Outstanding issues

- The UI has not yet been exercised against a live Supabase project; that needs the project URL and keys (see `docs/setup.md`).
- Records can be added, re-staged and deleted, but not yet fully edited in place.
- Sign-in events are recorded by Supabase Auth's own logs, not yet copied into `audit_events`.
- Plan limits other than businesses (seats, mailboxes) are defined but enforced only from Phase 2, when those features exist.
- Data region is stored as "unconfirmed" until it is decided.
- Passkeys, and SMS or WhatsApp second factors, are not offered.

## Next implementation steps (Phase 2)

1. Encrypted secret storage (envelope encryption with a KMS key).
2. IMAP/SMTP adapter and worker sync for the five DOAGE and Prova mailboxes; unified and per-business inboxes; compose with sender identities and signatures.
3. AI provider layer on Claude; thread insights; Pending Matters Register; commitments; daily briefing; Executive Assistant chat with citations.

Needed from Dominic for Phase 2: a Supabase project, the Anthropic API key, the worker host, and entering mailbox passwords in the app once the mail settings page exists.
