export const MAX_TRANSCRIPT = 400_000;

/**
 * Turns a transcript export into plain "Speaker: words" lines.
 * Handles WebVTT (Meet, Teams, Zoom) and SubRip (.srt); anything else is returned as plain text.
 */
export function cleanTranscript(raw: string, fileName = ""): string {
  const text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const isCaptions = /\.(vtt|srt)$/i.test(fileName) || /^WEBVTT/.test(text) || /^\d+\n\d{2}:\d{2}:\d{2}[,.]\d{3} --> /m.test(text);
  if (!isCaptions) return text.trim();
  const out: string[] = [];
  let skipping = false;
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (l === "") { skipping = false; continue; }
    if (skipping) continue;
    if (/^WEBVTT/.test(l) || /^(NOTE|STYLE|REGION)\b/.test(l)) { skipping = /^(NOTE|STYLE|REGION)\b/.test(l); continue; }
    if (/^\d+$/.test(l) || l.includes("-->")) continue;
    const voice = l.match(/^<v(?:\.[^ >]*)?\s+([^>]+)>(.*?)(?:<\/v>)?$/);
    const said = (voice ? `${(voice[1] ?? "").trim()}: ${voice[2] ?? ""}` : l).replace(/<[^>]+>/g, "").trim();
    if (!said) continue;
    const prev = out[out.length - 1];
    const speaker = said.match(/^([^:]{1,60}):\s/)?.[1];
    if (prev && speaker && prev.startsWith(`${speaker}: `)) out[out.length - 1] = `${prev} ${said.slice(speaker.length + 2)}`;
    else out.push(said);
  }
  return out.join("\n");
}

export const MEETING_STATUSES = {
  awaiting_notes: { label: "Notes on the way", tone: "gold" },
  notes_ready: { label: "Notes ready", tone: "good" },
} as const;
export type MeetingStatus = keyof typeof MEETING_STATUSES;

export const SOURCES = { live: "Recorded in the app", upload: "Transcript file", paste: "Pasted transcript" } as const;
