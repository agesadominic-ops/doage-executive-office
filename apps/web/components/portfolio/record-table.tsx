import Link from "next/link";
import { Trash2 } from "lucide-react";
import { Badge, EmptyState } from "@/components/ui/card";
import { formatDate, formatMoney } from "@/lib/utils";
import { labelFor, type EntitySpec } from "@/lib/portfolio";

type Row = Record<string, unknown> & { id: string };
type Action = (form: FormData) => Promise<void>;

function cell(spec: EntitySpec, row: Row, column: string) {
  const v = row[column];
  if (v === null || v === undefined || v === "") return <span className="text-muted">—</span>;
  const field = spec.fields.find((f) => f.name === column);
  if (field?.type === "date") return formatDate(String(v));
  if (field?.type === "money") return formatMoney(Number(v), String(row.currency ?? "KES"));
  if (Array.isArray(v)) return v.join(", ");
  if (field?.type === "select") return <Badge>{labelFor(String(v))}</Badge>;
  return String(v);
}

/** Table for any portfolio record type, with inline state change and delete when the user may edit. */
export function RecordTable({ spec, rows, business, canEdit, onChangeState, onDelete }: {
  spec: EntitySpec;
  rows: Row[];
  business: string;
  canEdit: boolean;
  onChangeState: Action;
  onDelete: Action;
}) {
  if (rows.length === 0) return <EmptyState title={`No ${spec.plural.toLowerCase()} yet`}>{canEdit ? "Add the first one below." : null}</EmptyState>;
  const stateField = spec.fields.find((f) => f.name === spec.stateField);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
          <tr>
            {spec.columns.map((c) => <th key={c} className="px-3 py-2 font-medium">{spec.fields.find((f) => f.name === c)?.label ?? labelFor(c)}</th>)}
            {canEdit ? <th className="px-3 py-2"><span className="sr-only">Actions</span></th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-line/60 align-top last:border-0">
              {spec.columns.map((c) => (
                <td key={c} className="px-3 py-2.5">
                  {canEdit && stateField && c === stateField.name ? (
                    <form action={onChangeState} className="flex gap-1">
                      <input type="hidden" name="business" value={business} />
                      <input type="hidden" name="entity" value={spec.key} />
                      <input type="hidden" name="id" value={row.id} />
                      <label className="sr-only" htmlFor={`state-${row.id}`}>{stateField.label}</label>
                      <select id={`state-${row.id}`} name="value" defaultValue={String(row[c])} className="h-10 sm:h-8 rounded-md border border-line bg-white px-2 text-xs">
                        {stateField.options?.map((o) => <option key={o} value={o}>{labelFor(o)}</option>)}
                      </select>
                      <button type="submit" className="h-10 sm:h-8 rounded-md border border-line px-2 text-xs hover:bg-navy-50">Save</button>
                    </form>
                  ) : spec.key === "projects" && c === spec.title ? (
                    <Link href={`/projects/${row.id}`} className="font-medium text-navy-700 underline-offset-2 hover:underline">{cell(spec, row, c)}</Link>
                  ) : (
                    cell(spec, row, c)
                  )}
                </td>
              ))}
              {canEdit ? (
                <td className="px-3 py-2.5 text-right">
                  <form action={onDelete}>
                    <input type="hidden" name="business" value={business} />
                    <input type="hidden" name="entity" value={spec.key} />
                    <input type="hidden" name="id" value={row.id} />
                    <button type="submit" className="rounded-md p-1.5 text-muted hover:bg-red-50 hover:text-danger" aria-label={`Delete ${String(row[spec.title])}`}>
                      <Trash2 size={15} />
                    </button>
                  </form>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
