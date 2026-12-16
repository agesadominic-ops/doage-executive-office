"use client";

import { usePathname } from "next/navigation";
import { useRef } from "react";

type Props = {
  businesses: Array<{ slug: string; name: string }>;
  selected: string | null;
  action: (form: FormData) => Promise<void>;
};

/** Switches the office between one business and the whole portfolio. Works without JS via the Apply button. */
export function BusinessSwitcher({ businesses, selected, action }: Props) {
  const back = usePathname();
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} action={action} className="flex w-full items-center gap-2 lg:w-auto">
      <input type="hidden" name="back" value={back} />
      <label htmlFor="business-switcher" className="sr-only">Business</label>
      <select
        id="business-switcher"
        name="slug"
        defaultValue={selected ?? ""}
        onChange={() => formRef.current?.requestSubmit()}
        className="h-10 w-full min-w-0 rounded-full border border-line bg-ivory-50 px-4 text-base text-ink sm:text-sm lg:h-9 lg:w-auto lg:rounded-lg lg:bg-white focus:border-navy-700 focus:outline-none"
      >
        <option value="">All businesses</option>
        {businesses.map((b) => (
          <option key={b.slug} value={b.slug}>{b.name}</option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="h-9 rounded-lg border border-line px-3 text-sm">Apply</button>
      </noscript>
    </form>
  );
}
