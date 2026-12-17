import { Button } from "@/components/ui/button";
import { isLogoUrl } from "@/lib/logos";

type Action = (form: FormData) => Promise<void>;

/** Upload or remove a logo. Works without JavaScript: a plain form posting the file to a server action. */
export function LogoForm({ label, current, upload, remove, hidden }: { label: string; current: string | null | undefined; upload: Action; remove: Action; hidden?: Record<string, string> }) {
  const fields = Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  const shown = isLogoUrl(current) ? current : null;
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex h-16 w-40 items-center justify-center rounded-lg border border-dashed border-line bg-ivory-50 p-2">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shown} alt={`${label} logo`} className="max-h-full max-w-full object-contain" />
        ) : <span className="text-xs text-muted">No logo yet</span>}
      </div>
      <form action={upload} className="flex flex-wrap items-center gap-2">
        {fields}
        <label className="sr-only" htmlFor={`logo-${label}`}>{label} logo</label>
        <input id={`logo-${label}`} name="logo" type="file" accept="image/png,image/jpeg,image/webp" required className="max-w-[230px] text-sm file:mr-2 file:rounded-md file:border file:border-line file:bg-white file:px-3 file:py-1.5 file:text-sm" />
        <Button type="submit" size="sm">{shown ? "Replace logo" : "Upload logo"}</Button>
      </form>
      {shown ? (
        <form action={remove}>{fields}<Button type="submit" size="sm" variant="outline">Remove</Button></form>
      ) : null}
      <p className="w-full text-xs text-muted">PNG, JPG or WebP, up to 1 MB. A wide logo on a white or clear background looks best.</p>
    </div>
  );
}
