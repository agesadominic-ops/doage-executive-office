import { Field, Input, Select, Textarea } from "@/components/ui/field";

type Defaults = {
  title?: string; business_id?: string | null; held_at?: string; duration_minutes?: number | null;
  participants?: string | null; visibility?: "private" | "shared";
};

/** Current Nairobi time as a datetime-local value. */
export function nairobiNow(date = new Date()) {
  return new Date(date.getTime() + 3 * 3600_000).toISOString().slice(0, 16);
}

export function MeetingFields({ businesses, defaults = {}, idPrefix = "m", hideDuration = false }: {
  businesses: Array<{ id: string; name: string }>; defaults?: Defaults; idPrefix?: string; hideDuration?: boolean;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Meeting title" htmlFor={`${idPrefix}-title`}>
          <Input id={`${idPrefix}-title`} name="title" required minLength={2} maxLength={200} defaultValue={defaults.title} placeholder="e.g. NCBA pilot check-in" />
        </Field>
      </div>
      <Field label="Date and time (Nairobi)" htmlFor={`${idPrefix}-held`}>
        <Input id={`${idPrefix}-held`} name="held_at" type="datetime-local" required defaultValue={defaults.held_at ?? nairobiNow()} />
      </Field>
      {hideDuration ? null : (
        <Field label="Length in minutes" htmlFor={`${idPrefix}-duration`} hint="Optional">
          <Input id={`${idPrefix}-duration`} name="duration_minutes" type="number" min={0} max={1440} defaultValue={defaults.duration_minutes ?? undefined} />
        </Field>
      )}
      <Field label="Business" htmlFor={`${idPrefix}-business`}>
        <Select id={`${idPrefix}-business`} name="business_id" defaultValue={defaults.business_id ?? ""}>
          <option value="">Personal (no business)</option>
          {businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
      </Field>
      <Field label="Who can see it" htmlFor={`${idPrefix}-visibility`}>
        <Select id={`${idPrefix}-visibility`} name="visibility" defaultValue={defaults.visibility ?? "private"}>
          <option value="private">Only me</option>
          <option value="shared">Everyone who can see the business</option>
        </Select>
      </Field>
      <div className="sm:col-span-2">
        <Field label="Who attended" htmlFor={`${idPrefix}-participants`} hint="Optional. Names help your assistant tell speakers apart.">
          <Textarea id={`${idPrefix}-participants`} name="participants" maxLength={2000} rows={2} defaultValue={defaults.participants ?? undefined} placeholder="e.g. Wanjiru (NCBA), Peter (Devicera)" />
        </Field>
      </div>
    </div>
  );
}
