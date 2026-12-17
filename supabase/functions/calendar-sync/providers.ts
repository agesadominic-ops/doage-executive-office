// Google Calendar and Microsoft Graph calls for calendar-sync: refresh access, read busy times, create and cancel
// invitations. Busy times keep only start, end and all-day; titles, places and attendees are never stored.

import { zonedToUtc } from "./busy.ts";

// Edge Functions run on Deno; the declaration lets the pure helpers below be unit-tested under Node too.
declare const Deno: { env: { get(key: string): string | undefined } };

export type Provider = "google" | "microsoft";
export type Busy = { start: string; end: string; allDay: boolean };
export class ProviderError extends Error {
  constructor(message: string, readonly revoked = false) {
    super(message);
  }
}

const NAMES: Record<Provider, string> = { google: "Google", microsoft: "Microsoft" };
const TOKEN_URL: Record<Provider, string> = {
  google: "https://oauth2.googleapis.com/token",
  microsoft: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
};
const SCOPE: Record<Provider, string> = {
  google: "openid email https://www.googleapis.com/auth/calendar.events",
  microsoft: "openid email offline_access User.Read Calendars.ReadWrite",
};
const ENV: Record<Provider, [string, string]> = {
  google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  microsoft: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"],
};

const timeout = () => AbortSignal.timeout(20_000);

/** Trades the stored refresh token for an access token. Returns a new refresh token when the provider rotates it. */
export async function refreshAccess(provider: Provider, refreshToken: string): Promise<{ access: string; refresh?: string }> {
  const [idKey, secretKey] = ENV[provider];
  const clientId = Deno.env.get(idKey);
  const secret = Deno.env.get(secretKey);
  if (!clientId || !secret) throw new ProviderError(`${NAMES[provider]} keys are not set up, so this calendar cannot be read.`);
  const body = new URLSearchParams({ client_id: clientId, client_secret: secret, refresh_token: refreshToken, grant_type: "refresh_token" });
  if (provider === "microsoft") body.set("scope", SCOPE.microsoft);
  const res = await fetch(TOKEN_URL[provider], { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: timeout() });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (json.error === "invalid_grant" || json.error === "unauthorized_client" || json.error === "interaction_required") {
      throw new ProviderError(`${NAMES[provider]} no longer allows access. Remove this calendar and connect it again.`, true);
    }
    throw new ProviderError(`${NAMES[provider]} did not answer properly (HTTP ${res.status}). It will be tried again.`);
  }
  return { access: json.access_token, refresh: json.refresh_token && json.refresh_token !== refreshToken ? json.refresh_token : undefined };
}

async function call(provider: Provider, access: string, url: string, init: RequestInit = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: timeout(),
  });
  if (res.status === 401 || res.status === 403) {
    throw new ProviderError(`${NAMES[provider]} refused access to the calendar (HTTP ${res.status}). Remove it and connect it again.`, true);
  }
  return res;
}

/** Google: event times as UTC instants. All-day events use dates in the given time zone. */
export function googleBusy(items: GoogleEvent[], timeZone: string): Busy[] {
  const out: Busy[] = [];
  for (const e of items) {
    if (e.status === "cancelled" || e.transparency === "transparent") continue;
    if (e.attendees?.some((a) => a.self && a.responseStatus === "declined")) continue;
    if (e.start?.dateTime && e.end?.dateTime) {
      out.push({ start: new Date(e.start.dateTime).toISOString(), end: new Date(e.end.dateTime).toISOString(), allDay: false });
    } else if (e.start?.date && e.end?.date) {
      out.push({ start: zonedMidnight(e.start.date, timeZone), end: zonedMidnight(e.end.date, timeZone), allDay: true });
    }
  }
  return out;
}

/** Microsoft: times come back in UTC because we ask for it (Prefer: outlook.timezone="UTC"). */
export function microsoftBusy(items: GraphEvent[], timeZone: string): Busy[] {
  const out: Busy[] = [];
  for (const e of items) {
    if (e.isCancelled || e.showAs === "free" || e.showAs === "workingElsewhere") continue;
    if (e.responseStatus?.response === "declined") continue;
    if (!e.start?.dateTime || !e.end?.dateTime) continue;
    if (e.isAllDay) {
      out.push({ start: zonedMidnight(e.start.dateTime.slice(0, 10), timeZone), end: zonedMidnight(e.end.dateTime.slice(0, 10), timeZone), allDay: true });
    } else {
      out.push({ start: new Date(`${e.start.dateTime.replace(/Z$/, "")}Z`).toISOString(), end: new Date(`${e.end.dateTime.replace(/Z$/, "")}Z`).toISOString(), allDay: false });
    }
  }
  return out;
}

/** The UTC instant of 00:00 on a date (YYYY-MM-DD) in a time zone. */
export function zonedMidnight(date: string, timeZone: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return zonedToUtc(y!, m!, d!, 0, 0, 0, timeZone).toISOString();
}

export type GoogleEvent = {
  status?: string;
  transparency?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
};
export type GraphEvent = {
  isCancelled?: boolean;
  isAllDay?: boolean;
  showAs?: string;
  responseStatus?: { response?: string };
  start?: { dateTime?: string };
  end?: { dateTime?: string };
};

export async function readBusy(provider: Provider, access: string, from: Date, to: Date, timeZone: string): Promise<Busy[]> {
  const busy: Busy[] = [];
  if (provider === "google") {
    let page: string | undefined;
    for (let i = 0; i < 20; i++) {
      const q = new URLSearchParams({
        timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", maxResults: "2500",
        fields: "nextPageToken,items(status,transparency,start,end,attendees(self,responseStatus))",
      });
      if (page) q.set("pageToken", page);
      const res = await call(provider, access, `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`);
      if (!res.ok) throw new ProviderError(`Google Calendar could not be read (HTTP ${res.status}).`);
      const json = await res.json();
      busy.push(...googleBusy(json.items ?? [], timeZone));
      page = json.nextPageToken;
      if (!page) break;
    }
    return busy;
  }
  let next: string | undefined = `https://graph.microsoft.com/v1.0/me/calendarView?${new URLSearchParams({
    startDateTime: from.toISOString(), endDateTime: to.toISOString(), $top: "500",
    $select: "isCancelled,isAllDay,showAs,responseStatus,start,end",
  })}`;
  for (let i = 0; i < 20 && next; i++) {
    const res = await call(provider, access, next, { headers: { Prefer: 'outlook.timezone="UTC"' } });
    if (!res.ok) throw new ProviderError(`Outlook could not be read (HTTP ${res.status}).`);
    const json = await res.json();
    busy.push(...microsoftBusy(json.value ?? [], timeZone));
    next = json["@odata.nextLink"];
  }
  return busy;
}

export type PushJob = {
  id: string;
  action: "create" | "cancel";
  title: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  location: string | null;
  agenda: string | null;
  guests: { name: string | null; email: string }[];
  event_id: string | null;
  organisation_name: string;
  feed_id: string | null;
  provider: Provider | null;
  token: string | null;
};

function description(job: PushJob) {
  return [job.agenda, `Scheduled through ${job.organisation_name}'s Executive Office.`].filter(Boolean).join("\n\n");
}

/** Creates the event in the host's calendar; the provider emails the guests. Returns the event id and online link. */
export async function createEvent(provider: Provider, access: string, job: PushJob): Promise<{ eventId: string; link: string | null }> {
  if (provider === "google") {
    const body = {
      summary: job.title,
      description: description(job),
      location: job.location ?? undefined,
      start: { dateTime: job.starts_at, timeZone: job.timezone },
      end: { dateTime: job.ends_at, timeZone: job.timezone },
      attendees: job.guests.map((g) => ({ email: g.email, displayName: g.name ?? undefined })),
      reminders: { useDefault: true },
      ...(job.location ? {} : { conferenceData: { createRequest: { requestId: job.id, conferenceSolutionKey: { type: "hangoutsMeet" } } } }),
    };
    const res = await call(provider, access, "https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all", {
      method: "POST",
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new ProviderError(`Google Calendar did not accept the meeting: ${json.error?.message ?? `HTTP ${res.status}`}`.slice(0, 400));
    const video = (json.conferenceData?.entryPoints ?? []).find((p: { entryPointType?: string; uri?: string }) => p.entryPointType === "video")?.uri;
    return { eventId: json.id, link: json.hangoutLink ?? video ?? null };
  }
  const base = {
    subject: job.title,
    body: { contentType: "text", content: description(job) },
    start: { dateTime: job.starts_at.replace(/Z$/, ""), timeZone: "UTC" },
    end: { dateTime: job.ends_at.replace(/Z$/, ""), timeZone: "UTC" },
    location: job.location ? { displayName: job.location } : undefined,
    attendees: job.guests.map((g) => ({ emailAddress: { address: g.email, name: g.name ?? g.email }, type: "required" })),
  };
  const post = (payload: unknown) => call(provider, access, "https://graph.microsoft.com/v1.0/me/events", { method: "POST", body: JSON.stringify(payload) });
  // A Teams link needs a work or school account; personal Outlook accounts fall back to a plain invitation.
  let res = job.location ? await post(base) : await post({ ...base, isOnlineMeeting: true, onlineMeetingProvider: "teamsForBusiness" });
  if (!res.ok && !job.location && res.status === 400) res = await post(base);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ProviderError(`Outlook did not accept the meeting: ${json.error?.message ?? `HTTP ${res.status}`}`.slice(0, 400));
  return { eventId: json.id, link: json.onlineMeeting?.joinUrl ?? null };
}

/** Cancels the event; the provider tells the guests. An event that is already gone counts as cancelled. */
export async function cancelEvent(provider: Provider, access: string, eventId: string): Promise<void> {
  const res = provider === "google"
    ? await call(provider, access, `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=all`, { method: "DELETE" })
    : await call(provider, access, `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(eventId)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ comment: "This meeting has been cancelled." }),
    });
  if (res.ok || res.status === 404 || res.status === 410) return;
  throw new ProviderError(`${NAMES[provider]} did not cancel the meeting (HTTP ${res.status}).`);
}
