"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/field";

// The Web Speech API is not in TypeScript's DOM types yet.
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
};
type RecognitionCtor = new () => Recognition;

function speechCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}
const noSubscribe = () => () => {};

const LANGUAGES = [
  ["en-KE", "English (Kenya)"],
  ["en-GB", "English (UK)"],
  ["en-US", "English (US)"],
  ["sw-KE", "Kiswahili"],
] as const;

const ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again.",
  "service-not-allowed": "Your browser's speech service is turned off. Try Chrome or Edge, or add a transcript file instead.",
  "audio-capture": "No microphone was found.",
  network: "The browser's speech service could not be reached. Check your connection.",
};

/** Live transcription in the browser while the meeting runs. The text stays editable before saving. */
export function MeetingRecorder() {
  const supported = useSyncExternalStore(noSubscribe, () => Boolean(speechCtor()), () => null);
  const [lang, setLang] = useState("en-KE");
  const [running, setRunning] = useState(false);
  const [text, setText] = useState("");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [minutes, setMinutes] = useState(0);
  const rec = useRef<Recognition | null>(null);
  const wanted = useRef(false);

  useEffect(() => () => { wanted.current = false; rec.current?.stop(); }, []);

  useEffect(() => {
    if (!running || startedAt === null) return;
    const t = setInterval(() => setMinutes(Math.round((Date.now() - startedAt) / 60000)), 15000);
    return () => clearInterval(t);
  }, [running, startedAt]);

  function begin() {
    const Ctor = speechCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let partial = "";
      let final = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (!res) continue;
        if (res.isFinal) final += res[0].transcript.trim() + " ";
        else partial += res[0].transcript;
      }
      if (final) setText((t) => (t && !t.endsWith("\n") && !t.endsWith(" ") ? t + " " : t) + final);
      setInterim(partial);
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      setError(ERRORS[e.error] ?? `Transcription stopped (${e.error}).`);
      wanted.current = false;
    };
    // Browsers end recognition after a pause; keep going until the person presses Stop.
    r.onend = () => {
      if (wanted.current) { try { r.start(); } catch { /* already running */ } }
      else { setRunning(false); setInterim(""); }
    };
    rec.current = r;
    wanted.current = true;
    setError(null);
    if (startedAt === null) setStartedAt(Date.now());
    r.start();
    setRunning(true);
  }

  function stop() {
    wanted.current = false;
    rec.current?.stop();
    setRunning(false);
    if (startedAt !== null) setMinutes(Math.max(1, Math.round((Date.now() - startedAt) / 60000)));
  }

  function newSpeaker() {
    setText((t) => (t.trim() ? t.trimEnd() + "\n" : t));
  }

  if (supported === false) {
    return (
      <p className="rounded-lg border border-line bg-ivory-50 px-4 py-3 text-sm text-muted">
        This browser cannot transcribe live. Use Chrome or Edge on your laptop or Android phone, or Safari on iPhone, or{" "}
        <Link href="/meetings?new=1#add" className="text-navy-700 underline">add a transcript</Link> after the meeting.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Field label="Language spoken" htmlFor="rec-lang">
            <Select id="rec-lang" value={lang} onChange={(e) => setLang(e.target.value)} disabled={running}>
              {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
        </div>
        {running ? (
          <Button type="button" variant="danger" onClick={stop}><Square size={16} aria-hidden /> Stop</Button>
        ) : (
          <Button type="button" variant="accent" onClick={begin} disabled={supported === null}>
            <Mic size={16} aria-hidden /> {text ? "Resume recording" : "Start recording"}
          </Button>
        )}
        {running ? (
          <>
            <Button type="button" variant="outline" onClick={newSpeaker}>New speaker line</Button>
            <span className="flex items-center gap-2 text-sm text-danger" role="status">
              <span className="size-2.5 animate-pulse rounded-full bg-danger" aria-hidden /> Listening · {minutes} min
            </span>
          </>
        ) : null}
      </div>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <Field label="Transcript" htmlFor="rec-text" hint="You can correct it, add speaker names (e.g. Wanjiru:) and add notes before saving.">
        <Textarea id="rec-text" name="transcript" rows={14} value={text} onChange={(e) => setText(e.target.value)} placeholder="The transcript appears here as people speak." />
      </Field>
      {interim ? <p className="-mt-2 text-sm italic text-muted" aria-live="polite">{interim}</p> : null}
      <input type="hidden" name="source" value="live" />
      {minutes ? <input type="hidden" name="duration_minutes" value={minutes} /> : null}
      <p className="text-xs text-muted">
        Words are turned into text by your browser&apos;s built-in speech service (Google in Chrome, Microsoft in Edge,
        Apple in Safari). No audio is saved, only the text you keep. Tell the people in the meeting that you are taking a transcript.
      </p>
      <Button type="submit" disabled={running || text.trim().length < 20}>Save the meeting</Button>
    </div>
  );
}
