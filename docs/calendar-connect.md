# Direct Google and Outlook calendar connection

People connect their calendar under **Settings > Calendars > Connect by signing in**. After that:

- Every 15 minutes the `calendar-sync` Edge Function reads when they are busy (start and end only) and booking pages
  skip those times.
- **Schedule a meeting** can send the invite from their own Google Calendar (adds a Google Meet link) or Outlook
  (adds a Teams link for work or school accounts). Google or Microsoft emails the guests. Cancelling removes it from
  everyone's calendar. If the calendar refuses, the usual email invitation goes out instead.

Only a refresh token is stored, in Supabase Vault. The sign-in runs in the `calendar-oauth` Edge Function
(JWT check off, because the browser arrives from Google and Microsoft). Migration: `0030_calendar_connect.sql`.

## One-time setup (free)

Both providers need an app registration. The keys go into **Supabase > Edge Functions > Secrets**, never into
code, chat or the web app.

Redirect address for both:

```
https://qqxlspygvptectwdroil.supabase.co/functions/v1/calendar-oauth/callback
```

### Google (about 10 minutes)

1. Open https://console.cloud.google.com and create a project, for example "DOAGE Executive Office".
2. **APIs and services > Library**: enable **Google Calendar API**.
3. **Google Auth Platform** (OAuth consent screen): app name and support email; audience **External**.
   Under **Data access** add the scope `https://www.googleapis.com/auth/calendar.events`.
4. Under **Audience**, choose **Publish app** (In production). While an app is in "Testing", Google ends
   access after 7 days. Until Google verifies the app, people see an "unverified app" screen (choose Advanced,
   then continue) and at most 100 people can connect.
5. **Clients > Create client > Web application**. Add the redirect address above under
   **Authorised redirect URIs**. Copy the **Client ID** and **Client secret**.
6. In Supabase add the secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### Microsoft (about 10 minutes)

1. Open https://entra.microsoft.com > **App registrations > New registration**.
2. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**.
   Redirect URI: platform **Web**, the address above.
3. **Certificates and secrets > New client secret** (24 months). Copy its **Value** straight away.
4. **API permissions > Add a permission > Microsoft Graph > Delegated**: `Calendars.ReadWrite`, `User.Read`,
   `offline_access`, `openid`, `email`.
5. From **Overview** copy the **Application (client) ID**.
6. In Supabase add the secrets `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`.

Some company Microsoft tenants only let an administrator approve new apps; their administrator then grants
consent once. The client secret expires: set a reminder to make a new one before the date shown.

## Operations

- `app.calendar_sources_due` hands calendar-sync every kind of calendar (iCal links and signed-in accounts).
- `app.meeting_pushes_due` and `app.record_meeting_push` create and cancel invites in the host's calendar.
- A calendar whose access was withdrawn shows "no longer allows access" on the Calendars page; the person removes
  it and connects again.
