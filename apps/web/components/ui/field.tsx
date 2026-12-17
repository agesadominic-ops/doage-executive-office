import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { fieldHelp } from "@/lib/field-help";
import { FieldHelp } from "./field-help";

const control = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink shadow-[0_1px_0_rgba(14,26,43,0.03)] transition-[border-color,box-shadow] placeholder:text-muted/60 hover:border-navy-100 focus:border-gold-500 focus:outline-none focus:ring-4 focus:ring-gold-100";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(control, "h-11 sm:h-10", className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(control, "min-h-20", className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(control, "h-11 sm:h-10", className)} {...props}>
      {children}
    </select>
  );
}

export function Field({ label, htmlFor, hint, help, children }: { label: string; htmlFor: string; hint?: string; help?: string | false; children: ReactNode }) {
  const explanation = help === false ? undefined : help ?? fieldHelp(label);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <label htmlFor={htmlFor} className="text-sm font-medium text-ink">
          {label}
        </label>
        {explanation ? <FieldHelp text={explanation} label={label} /> : null}
      </div>
      {children}
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
