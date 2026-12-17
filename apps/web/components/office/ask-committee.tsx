"use client";

import { useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Camera, Mic, Paperclip, Send, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/field";

type Business = { id: string; name: string };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
  start(): void; stop(): void;
};
type RecognitionCtor = new () => Recognition;
const speechCtor = () => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
const noSubscribe = () => () => {};

const MAX_FILES = 5;
const MAX_TOTAL = 4 * 1024 * 1024;
const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg,image/*";

/** Phone photos are large: shrink them to at most 1800 pixels as JPEG so they fit the upload limit. */
async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  if (file.size < 400 * 1024 && /^image\/(jpeg|png)$/.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!blob || (blob.size >= file.size && /^image\/(jpeg|png)$/.test(file.type))) return file;
    return new File([blob], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export function AskCommittee({ action, businesses, defaultBusiness }: { action: (form: FormData) => Promise<void>; businesses: Business[]; defaultBusiness: string }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const canDictate = useSyncExternalStore(noSubscribe, () => Boolean(speechCtor()), () => false);
  const photo = useRef<HTMLInputElement>(null);
  const attach = useRef<HTMLInputElement>(null);
  const [business, setBusiness] = useState(defaultBusiness);

  async function add(list: FileList | null) {
    if (!list?.length) return;
    setError("");
    const shrunk = await Promise.all([...list].map(shrinkImage));
    const next = [...files, ...shrunk].slice(0, MAX_FILES);
    if (files.length + shrunk.length > MAX_FILES) setError(`You can attach up to ${MAX_FILES} files.`);
    if (next.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) { setError("Those files are too large together (4 MB at most). Remove one or attach a smaller copy."); return; }
    setFiles(next);
  }

  function dictate() {
    if (listening) { rec.current?.stop(); return; }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = "en-KE"; r.continuous = true; r.interimResults = false;
    r.onresult = (e) => {
      let said = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i]!.isFinal) said += e.results[i]![0].transcript;
      if (said) setText((t) => (t ? `${t.trimEnd()} ${said.trim()}` : said.trim()));
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (text.trim().length < 3) { setError("Write a few words about what is on your mind."); return; }
    rec.current?.stop();
    const form = new FormData();
    form.set("text", text);
    form.set("business_id", business);
    for (const f of files) form.append("files", f);
    start(() => action(form));
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="relative">
        <label htmlFor="ask-text" className="sr-only">What is on your mind?</label>
        <Textarea id="ask-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={8000} className="min-h-40 text-base sm:text-[15px]"
          placeholder={"Write it the way you would tell your team. For example: We have agreed Genine as our South Africa MD. Help me with her job description and how we should work together."} />
      </div>
      {files.length ? (
        <ul className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-full border border-line bg-ivory-100 py-1 pl-3 pr-1 text-xs text-ink">
              <span className="max-w-48 truncate">{f.name}</span>
              <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} className="rounded-full p-1 hover:bg-navy-50" aria-label={`Remove ${f.name}`}><X size={12} /></button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <input ref={photo} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        <input ref={attach} type="file" accept={ACCEPT} multiple className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        <Button type="button" variant="outline" size="sm" onClick={() => photo.current?.click()}><Camera size={16} /> Take a photo</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => attach.current?.click()}><Paperclip size={16} /> Attach a file</Button>
        {canDictate ? (
          <Button type="button" variant={listening ? "danger" : "outline"} size="sm" onClick={dictate}>
            {listening ? <><Square size={14} /> Stop</> : <><Mic size={16} /> Speak</>}
          </Button>
        ) : null}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">More (optional)</summary>
        <div className="mt-3 max-w-sm">
          <Field label="Which business is it about?" htmlFor="ask-business">
            <Select id="ask-business" value={business} onChange={(e) => setBusiness(e.target.value)}>
              <option value="">The whole group</option>
              {businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
        </div>
      </details>
      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
      <Button type="submit" disabled={pending} size="lg"><Send size={16} /> {pending ? "Sending…" : "Ask the committee"}</Button>
    </form>
  );
}
