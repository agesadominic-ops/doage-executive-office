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

const DRAFT_KEY = "doage.meeting-draft.v1";
type Draft = { text: string; lang: string; startedAt: number | null; savedAt: number; submitted?: boolean };
// These errors will not go away by retrying; every other error is retried automatically.
const FATAL = new Set(["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"]);

function readDraft(): Draft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch { return null; }
}
function writeDraft(d: Draft | null) {
  try {
    if (d) window.localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    else window.localStorage.removeItem(DRAFT_KEY);
  } catch { /* storage full or blocked: the text is still on the page */ }
}

type WakeLock = { release(): Promise<void> };
async function keepAwake(): Promise<WakeLock | null> {
  const nav = navigator as unknown as { wakeLock?: { request(type: "screen"): Promise<WakeLock> } };
  try { return (await nav.wakeLock?.request("screen")) ?? null; } catch { return null; }
}

/**
 * Live transcription in the browser while the meeting runs. The text stays editable before saving.
 * Phones pause speech recognition often (silence, screen off, network blips), so it restarts by
 * itself until Stop is pressed, keeps the screen awake, saves the text on the device as it goes
 * and warns before the page is left with an unsaved transcript.
 */
export function MeetingRecorder() {
  const supported = useSyncExternalStore(noSubscribe, () => Boolean(speechCtor()), () => null);
  const [lang, setLang] = useState("en-KE");
  const [running, setRunning] = useState(false);
  const [text, setText] = useState("");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [minutes, setMinutes] = useState(0);
  const rec = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const active = useRef(false);
  const retries = useRef(0);
  const restartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wake = useRef<WakeLock | null>(null);
  const submitting = useRef(false);
  const loaded = useRef(false);
  const root = useRef<HTMLDivElement | null>(null);
  const textRef = useRef("");
  textRef.current = text;

  // Bring back a transcript that was not saved (page left, phone reloaded the tab, save failed).
  useEffect(() => {
    // Read after hydration so the server and the first client render match.
    const t = setTimeout(() => {
      const d = readDraft();
      const saveFailed = new URLSearchParams(window.location.search).has("error");
      if (d && d.submitted && !saveFailed) writeDraft(null);
      else if (d && d.text.trim()) {
        setText(d.text);
        setLang(d.lang || "en-KE");
        setStartedAt(d.startedAt);
        setRestoredAt(d.savedAt);
      }
      loaded.current = true;
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Save on the device as the words arrive.
  useEffect(() => {
    if (!loaded.current) return;
    if (text.trim()) writeDraft({ text, lang, startedAt, savedAt: Date.now() });
    else if (!running) writeDraft(null);
  }, [text, lang, startedAt, running]);

  // Warn before leaving with words that have not been saved: closing the tab, reloading, or a link in the app.
  useEffect(() => {
    const unsaved = () => !submitting.current && textRef.current.trim().length > 0;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!unsaved()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e: MouseEvent) => {
      if (!unsaved() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.hash)) return;
      const msg = wanted.current
        ? "Recording is still running. If you leave this page, recording stops. Your words so far are kept on this device and come back when you return. Leave anyway?"
        : "Your transcript is not saved yet. It is kept on this device and comes back when you return to Record. Leave anyway?";
      if (!window.confirm(msg)) { e.preventDefault(); e.stopPropagation(); }
    };
    const form = root.current?.closest("form");
    const onSubmit = () => {
      submitting.current = true;
      writeDraft({ text: textRef.current, lang, startedAt, savedAt: Date.now(), submitted: true });
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    form?.addEventListener("submit", onSubmit);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
      form?.removeEventListener("submit", onSubmit);
    };
  }, [lang, startedAt]);

  // Phones stop listening when the screen turns off or the app goes to the background: pick up again on return.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !wanted.current) return;
      void keepAwake().then((w) => { wake.current = w; });
      if (!active.current) restart(0);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  });

  useEffect(() => () => {
    wanted.current = false;
    if (restartTimer.current) clearTimeout(restartTimer.current);
    rec.current?.stop();
    void wake.current?.release();
  }, []);

  useEffect(() => {
    if (!running || startedAt === null) return;
    const tick = () => setMinutes(Math.max(0, Math.round((Date.now() - startedAt) / 60000)));
    tick();
    const t = setInterval(tick, 15000);
    return () => clearInterval(t);
  }, [running, startedAt]);

  function restart(delay: number) {
    if (restartTimer.current) clearTimeout(restartTimer.current);
    restartTimer.current = setTimeout(() => {
      restartTimer.current = null;
      if (!wanted.current || active.current || !rec.current) return;
      try {
        rec.current.start();
        active.current = true;
      } catch {
        // Not ready yet: try again a little later, slowing down so a broken service is not hammered.
        retries.current += 1;
        restart(Math.min(5000, 300 * 2 ** Math.min(retries.current, 4)));
      }
    }, delay);
  }

  function begin() {
    const Ctor = speechCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = lang;
    // Chrome on Android repeats words in continuous mode, so there it listens phrase by phrase and restarts.
    r.continuous = !/Android/i.test(navigator.userAgent);
    r.interimResults = true;
    r.onresult = (e) => {
      retries.current = 0;
      setNotice(null);
      let partial = "";
      let final = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (!res) continue;
        if (res.isFinal) final += res[0].transcript.trim() + " ";
        else partial += res[0].transcript;
      }
      if (final.trim()) setText((t) => (t && !t.endsWith("\n") && !t.endsWith(" ") ? t + " " : t) + final);
      setInterim(partial);
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      if (FATAL.has(e.error)) {
        setError(ERRORS[e.error] ?? `Transcription stopped (${e.error}).`);
        wanted.current = false;
        return;
      }
      retries.current += 1;
      setNotice(e.error === "network" ? "The connection dropped. Still recording: picking up again…" : "Picking up again…");
    };
    // Browsers end recognition after a pause; keep going until the person presses Stop.
    r.onend = () => {
      active.current = false;
      if (wanted.current) {
        restart(retries.current ? Math.min(5000, 300 * 2 ** Math.min(retries.current, 4)) : 150);
      } else {
        setRunning(false);
        setInterim("");
        void wake.current?.release();
        wake.current = null;
      }
    };
    rec.current = r;
    wanted.current = true;
    retries.current = 0;
    setError(null);
    setNotice(null);
    setRestoredAt(null);
    if (startedAt === null) setStartedAt(Date.now());
    try { r.start(); active.current = true; } catch { restart(300); }
    setRunning(true);
    void keepAwake().then((w) => { wake.current = w; });
  }

  function stop() {
    wanted.current = false;
    if (restartTimer.current) clearTimeout(restartTimer.current);
    rec.current?.stop();
    setRunning(false);
    setInterim("");
    setNotice(null);
    void wake.current?.release();
    wake.current = null;
    if (startedAt !== null) setMinutes(Math.max(1, Math.round((Date.now() - startedAt) / 60000)));
  }

  function discard() {
    if (!window.confirm("Delete this unsaved transcript from this device?")) return;
    setText("");
    setStartedAt(null);
    setMinutes(0);
    setRestoredAt(null);
    writeDraft(null);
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
    <div ref={root} className="space-y-4">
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
      {restoredAt ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-ivory-50 px-4 py-3 text-sm">
          <span>Your unsaved transcript from {new Date(restoredAt).toLocaleString()} was brought back. Press Resume recording to carry on, or save it.</span>
          <Button type="button" size="sm" variant="outline" onClick={discard}>Discard it</Button>
        </div>
      ) : null}
      {notice && running ? <p role="status" className="text-sm text-muted">{notice}</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <Field label="Transcript" htmlFor="rec-text" hint="You can correct it, add speaker names (e.g. Wanjiru:) and add notes before saving.">
        <Textarea id="rec-text" name="transcript" rows={14} value={text} onChange={(e) => setText(e.target.value)} placeholder="The transcript appears here as people speak." />
      </Field>
      {interim ? <p className="-mt-2 text-sm italic text-muted" aria-live="polite">{interim}</p> : null}
      <input type="hidden" name="source" value="live" />
      {minutes ? <input type="hidden" name="duration_minutes" value={minutes} /> : null}
      <p className="text-xs text-muted">
        Words are turned into text by your browser&apos;s built-in speech service (Google in Chrome, Microsoft in Edge,
        Apple in Safari). No audio is saved, only the text you keep. The text is also kept on this device until you save
        it, so it is not lost if the page closes. Keep this page open while recording. Tell the people in the meeting that you are taking a transcript.
      </p>
      <Button type="submit" disabled={running || text.trim().length < 20}>Save the meeting</Button>
    </div>
  );
}
