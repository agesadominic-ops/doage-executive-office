"use client";

import { useId, useState } from "react";
import { HelpCircle } from "lucide-react";

/** A small ? beside a label; tapping it opens a plain-language explanation of the field. */
export function FieldHelp({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={id}
        aria-label={`What is "${label}"?`}
        className={`inline-grid size-5 place-items-center rounded-full transition-colors ${open ? "bg-gold-100 text-gold-600" : "text-muted/60 hover:text-gold-600"}`}
      >
        <HelpCircle size={15} />
      </button>
      {open ? (
        <span id={id} role="note" className="mt-1 block basis-full rounded-lg bg-gold-100/60 px-3 py-2 text-xs font-normal leading-relaxed text-ink animate-in">
          {text}
        </span>
      ) : null}
    </>
  );
}
