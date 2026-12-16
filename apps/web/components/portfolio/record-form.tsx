import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { CURRENCIES, labelFor, type EntitySpec } from "@/lib/portfolio";

/** Add form for any portfolio record type, generated from its field specs. */
export function RecordForm({ spec, business, action }: { spec: EntitySpec; business: string; action: (form: FormData) => Promise<void> }) {
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="business" value={business} />
      <input type="hidden" name="entity" value={spec.key} />
      {spec.fields.map((f) => {
        const id = `${spec.key}-${f.name}`;
        const wide = f.type === "textarea";
        return (
          <div key={f.name} className={wide ? "sm:col-span-2" : undefined}>
            <Field label={f.label} htmlFor={id} hint={f.hint}>
              {f.type === "textarea" ? (
                <Textarea id={id} name={f.name} maxLength={5000} />
              ) : f.type === "select" ? (
                <Select id={id} name={f.name} defaultValue={f.options?.[0]}>
                  {f.options?.map((o) => <option key={o} value={o}>{labelFor(o)}</option>)}
                </Select>
              ) : f.type === "currency" ? (
                <Select id={id} name={f.name} defaultValue="KES">
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </Select>
              ) : f.type === "score" ? (
                <Select id={id} name={f.name} defaultValue="3">
                  {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                </Select>
              ) : (
                <Input
                  id={id}
                  name={f.name}
                  required={f.required}
                  type={f.type === "date" ? "date" : f.type === "money" || f.type === "number" ? "number" : "text"}
                  step={f.type === "money" ? "0.01" : f.type === "number" ? "any" : undefined}
                  min={f.type === "money" ? 0 : undefined}
                  maxLength={f.type === "text" || f.type === "list" ? 300 : undefined}
                />
              )}
            </Field>
          </div>
        );
      })}
      <div className="sm:col-span-2">
        <Button type="submit">Add {spec.label.toLowerCase()}</Button>
      </div>
    </form>
  );
}
