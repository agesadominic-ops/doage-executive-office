# Phase 2 report: Email and pending matters

Phase 2 connects DOAGE's mailboxes and turns them into a register of what needs Dominic. Mail syncs on its own inside Supabase every five minutes, simple rules open a matter for each thread that asks something of him, and Claude reviews the matters three times a day to filter noise, summarise threads and draft replies. Nothing is ever sent automatically.

## Features completed

- **Mailbox connections.** cPanel IMAP/SMTP accounts added from Settings → Mail. Passwords are typed into the app once and stored in Supabase Vault; the app never reads them back. Each mailbox can be linked to a business. Seven mailboxes are connected and syncing.
- **Mail sync inside Supabase.** A Supabase Edge Function (`mail-sync`) fetches new mail in batches of ten, so each run stays within the free plan's CPU limit, and calls itself again until a mailbox is caught up. A `pg_cron` job starts it for every active mailbox every five minutes, and adding a mailbox starts a sync at once. Errors are stored on the mailbox and shown in settings. No paid host and no GitHub Actions are needed.
- **Unified inbox** (`/mail`) of synced messages, filtered by the mailboxes the viewer may read.
- **Pending Matters Register** (`/matters`). One matter per conversation, with the brief's eight statuses: New, Awaiting My Response, Awaiting External Response, In Progress, Delegated, Overdue, Resolved and Closed. Reading an email never resolves a matter; only a person does. When Dominic replies from any mail client, the IMAP "answered" flag moves the matter to Awaiting External Response, and a new message that asks something reopens a resolved matter. Statuses a person set (In Progress, Delegated, Closed) are never changed by sync. Views: Needs me, Waiting on others, In progress, All open, Filtered out and Done. Matters can also be added by hand.
- **Matter detail.** Summary, developments, open questions, commitments, next steps, a suggested reply (read-only; it is never sent), the latest email, and a full history with notes. Status, delegate, due date, owner and "Does it need you?" can be changed on the page; Delegated requires a delegate.
- **Overdue marking.** A daily job marks open matters past their due date as Overdue.
- **Daily briefing** on Today: replies owed, people Dominic is waiting for, overdue matters and open actions, with low-value matters left out.
- **Claude review.** Claude, running as a scheduled task on Dominic's own Claude plan (06:43, 12:43 and 17:43 Nairobi time), reviews every matter with new activity: it sorts each one into needs a reply, for information, or no reply needed; writes the summary and insight; drafts a reply; sets a due date when the mail names one; and opens matters for important mail the rules missed. A person's own triage always wins. The process is documented in `docs/mail-review.md`.

## Database changes

| File | Contents |
| --- | --- |
| `0008_pin_search_paths.sql` | Empty `search_path` on every helper function |
| `0009_mail.sql` | Mail accounts with Vault-stored passwords, synced messages, mailbox access grants, `record_mail_messages` and credential lookup for the sync role only |
| `0010_mail_sync_schedule.sql` | `pg_net` and `pg_cron`; `request_mail_sync`, `request_all_mail_syncs`; sync token and function URL in Vault; five-minute schedule; sync-on-insert trigger |
| `0011_matters.sql` | `matters` and `matter_events`; visibility rule (mailbox matters follow mailbox access, manual matters follow owner, delegate or business); history and status-stamp triggers; thread keys, quoted-text stripping and reply-needed rules; `refresh_matters`; answered flag; daily overdue job; mailbox-to-business link |
| `0012_matter_insights.sql` | Triage, insight, suggested reply and review time on matters; person-overrides-Claude trigger; `matters_to_review` view; `record_matter_insight` and `open_matter_from_message` for the review only |
| `0013_review_watermark.sql` | Review watermark so each scheduled review reads only mail that arrived since the last one |

All are applied to the live project.

## Integrations implemented

- **cPanel IMAP** through imapflow and mailparser in a Supabase Edge Function.
- **Supabase Vault, pg_cron and pg_net** for passwords, scheduling and calling the function.
- **Claude** through a scheduled Claude task on Dominic's plan, which reads and writes only through the review functions above. The in-app AI provider layer is not connected, because the free MVP has no paid API key.

## Security considerations

- Mailbox passwords exist only in Vault. The web app cannot read them, and only the sync function's database login can fetch one.
- The sync function is called only with a random token kept in Vault; it is not open to the public.
- Matters inherit mailbox access, so a team member sees a mailbox's matters only if they can read that mailbox.
- The review functions can't be called by app users; Claude cannot change a person's triage or status decisions.
- Email content is treated as data. The review instructions say so explicitly, and Claude can only write summaries, triage, notes and drafts, never send mail or change decisions.
- Suggested replies are text on the page. There is no send button.

## Tests performed

| Suite | Result |
| --- | --- |
| Database, RLS and matters (`packages/db`, Postgres 16, real `authenticated` users) | 43 passed |
| Core domain logic | 11 passed |
| Worker tasks | 9 passed |
| Web validation logic | 5 passed |
| Type check, lint, production build | passed |
| Live: seven mailboxes synced without errors; 70 matters reviewed | passed |

The new database tests cover: detecting matters and ignoring bulk mail; read does not mean resolved; answered moves to Awaiting External Response; human statuses are kept; resolved matters reopen; overdue marking; Delegated needs a delegate; visibility rules; manual matters and notes; Claude's review (noise is filtered, not closed; a person's triage wins; users can't call the review functions); and opening a matter from missed mail.

## Outstanding issues

- Composing and sending mail from the app is not built yet. Replies are sent from Dominic's usual mail client.
- The Executive Assistant chat with citations needs an in-app AI provider, which needs a paid API key. It is deferred until Dominic chooses to add one.
- Gmail and Microsoft 365 mailboxes are not supported yet.
- A delegate on a mailbox matter can see it only if they are also given access to that mailbox.
- Claude reviews three times a day, not continuously.
- PR #1 is still open, and the GitHub default branch should be set to `main`.
- No system mailer is set up, so invitation emails can't be sent yet.

## Next implementation steps

1. Executive Office workspace: a personal space for private notes, priorities and follow-ups.
2. Business Portfolio Office extensions: each business's matters and mail alongside its pipeline, risks and KPIs.
3. Knowledge Centre: documents and institutional memory, stored in Supabase Storage.
4. Executive Booking: public booking pages with availability rules.
5. AI Executive Committee and Decision Room, using the same scheduled-review pattern while there is no API key. Recommendations are never approved automatically.
