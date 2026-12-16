"use client";

import { useRef } from "react";

type Props = {
  organisations: Array<{ id: string; name: string }>;
  selected: string;
  action: (form: FormData) => Promise<void>;
};

/** Switches between the organisations the user belongs to. Works without JS via the Switch button. */
export function OrganisationSwitcher({ organisations, selected, action }: Props) {
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} action={action} className="mt-3">
      <label htmlFor="organisation-switcher" className="mb-1 block text-[11px] uppercase tracking-[0.14em] text-gold-400">
        Organisation
      </label>
      <select
        id="organisation-switcher"
        name="org"
        defaultValue={selected}
        onChange={() => formRef.current?.requestSubmit()}
        className="h-9 w-full rounded-lg border border-navy-700 bg-navy-800 px-2 text-sm text-ivory-100 focus:outline-none"
      >
        {organisations.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="mt-2 text-xs text-muted-dark underline">Switch</button>
      </noscript>
    </form>
  );
}
