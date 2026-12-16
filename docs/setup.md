# Setup guide

This is everything needed to run DOAGE Executive Office in a real environment. Values in angle brackets come from your own accounts; none of them belong in the repository.

## 1. Supabase

1. Create a Supabase project. Choose the region after confirming the data-protection position (see the design pack, section 10); record it in `organisations.data_region`.
2. Authentication settings:
   - Enable **Email** sign-in with email confirmation.
   - Enable **MFA (TOTP)**. Owners, admins and executives cannot see any data until they verify a code.
   - Set **Site URL** to the app URL and add `<app-url>/auth/callback` to the redirect allow list.
   - Configure custom SMTP for auth emails (for example a cPanel mailbox) so confirmations come from your domain.
   - Optional: enable Google and Microsoft (Azure) providers, then list them in `NEXT_PUBLIC_AUTH_PROVIDERS`.
3. Apply the schema using the project's direct Postgres connection string (Settings → Database):

   ```bash
   DATABASE_URL='<direct connection string>' pnpm db:migrate
   ```

   This installs the graphile-worker queue and applies `packages/db/migrations` in order. Re-running is safe.
4. Create the worker's login role (SQL editor), with a password from your secret store:

   ```sql
   create role doage_worker_login login password '<strong password>' in role doage_worker;
   ```

## 2. Web app (Vercel)

1. Import the repository, set the root directory to `apps/web`.
2. Environment variables:

   | Variable | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anon (public) key |
   | `NEXT_PUBLIC_APP_URL` | Public URL of the app |
   | `NEXT_PUBLIC_AUTH_PROVIDERS` | Empty, or `google,azure` |

   The web app needs no service-role key: every query runs as the signed-in user under RLS.

## 3. Worker (Railway, Render or Fly.io)

Run `pnpm --filter @doage/worker start` as an always-on service with the variables in `apps/worker/.env.example`. `DATABASE_URL` uses the `doage_worker_login` role. `SMTP_*` is the mailbox that sends invitations.

## 4. First tenant

1. Open the app and create your account, confirm the email, and set up the authenticator app.
2. Seed DOAGE Holdings and its four businesses, linking your account as owner:

   ```bash
   DATABASE_URL='<direct connection string>' DOAGE_OWNER_EMAIL='<your sign-in email>' pnpm db:seed
   ```

   (Alternatively, the onboarding screen lets any new user create an organisation; the seed adds the DOAGE businesses and the internal unlimited plan.)

## Free-tier hosting notes

- Supabase Free and Vercel Hobby are enough for the MVP. Vercel builds `apps/web` (set as the project's root directory, Node 22, functions in `fra1` next to the Frankfurt database).
- Only public values go in Vercel: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the publishable key) and `NEXT_PUBLIC_APP_URL`. The database password and service keys never go into the web app.
- Supabase grants every table in `public` to `anon` and `authenticated` by default. Migration 0003 revokes those grants before applying its own, and the test shim mirrors Supabase's defaults so the tests catch a regression.

## Background worker on GitHub Actions (free)

`.github/workflows/worker.yml` runs the worker every 30 minutes with `--once`: it queues a sync for every
active mailbox, sends queued email and exits. GitHub only runs scheduled workflows on the repository's
default branch, so set the default branch to `main` and merge the work there.

1. In the Supabase SQL editor, create the worker's login with a password you generate (never paste it in chat):
   `create role doage_worker_login login password '<long random password>' in role doage_worker;`
2. In GitHub, add a repository secret `WORKER_DATABASE_URL` with the session pooler string from
   Supabase (Connect → Session pooler), using `doage_worker_login.<project-ref>` as the user and the password above.
3. Optional, for invitation emails: add `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM` secrets
   for a mailbox that sends system email. Without them, invitations are marked as not sent.
4. Run the workflow once from the Actions tab to check it.

Mailbox passwords are not GitHub secrets: each person enters theirs on the Mail accounts page, and it is stored in Supabase Vault.
