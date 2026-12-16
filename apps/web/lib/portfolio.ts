import { z } from "zod";

/**
 * Configuration for the business-scoped record types in the Business Portfolio Office.
 * One generic form, table and set of server actions serve every type listed here.
 */
export type FieldType = "text" | "textarea" | "date" | "money" | "number" | "select" | "list" | "currency" | "score";

export type FieldSpec = { name: string; label: string; type: FieldType; required?: boolean; options?: readonly string[]; hint?: string };

export type EntitySpec = {
  key: EntityKey;
  table: string;
  label: string;
  plural: string;
  title: string; // column used as the row's title
  stateField?: string; // field whose value can be changed inline
  fields: FieldSpec[];
  columns: string[];
  orderBy: string;
};

export const PROJECT_STATUSES = ["planned", "active", "at_risk", "on_hold", "completed", "cancelled"] as const;
export const DEAL_STAGES = ["lead", "qualified", "proposal", "negotiation", "won", "lost"] as const;
export const PARTNERSHIP_STAGES = ["exploring", "negotiating", "pilot", "active", "paused", "ended"] as const;
export const RISK_STATUSES = ["open", "mitigating", "closed"] as const;
export const CURRENCIES = ["KES", "USD", "EUR", "GBP", "UGX", "TZS", "RWF", "ZAR", "NGN"] as const;

export const ENTITIES = {
  contacts: {
    key: "contacts",
    table: "contacts",
    label: "Contact",
    plural: "Contacts",
    title: "full_name",
    fields: [
      { name: "full_name", label: "Name", type: "text", required: true },
      { name: "company", label: "Organisation", type: "text" },
      { name: "role_title", label: "Role", type: "text" },
      { name: "emails", label: "Email addresses", type: "list", hint: "Separate several with commas." },
      { name: "phone", label: "Phone", type: "text" },
      { name: "notes", label: "Notes", type: "textarea" },
    ],
    columns: ["full_name", "company", "role_title", "emails", "phone"],
    orderBy: "full_name",
  },
  projects: {
    key: "projects",
    table: "projects",
    label: "Project",
    plural: "Projects",
    title: "name",
    stateField: "status",
    fields: [
      { name: "name", label: "Name", type: "text", required: true },
      { name: "status", label: "Status", type: "select", options: PROJECT_STATUSES },
      { name: "owner_name", label: "Owner", type: "text" },
      { name: "start_date", label: "Start", type: "date" },
      { name: "due_date", label: "Due", type: "date" },
      { name: "description", label: "Description", type: "textarea" },
    ],
    columns: ["name", "status", "owner_name", "due_date"],
    orderBy: "due_date",
  },
  deals: {
    key: "deals",
    table: "deals",
    label: "Deal",
    plural: "Sales pipeline",
    title: "name",
    stateField: "stage",
    fields: [
      { name: "name", label: "Opportunity", type: "text", required: true },
      { name: "counterparty", label: "Customer or partner", type: "text" },
      { name: "stage", label: "Stage", type: "select", options: DEAL_STAGES },
      { name: "value_amount", label: "Value", type: "money" },
      { name: "currency", label: "Currency", type: "currency" },
      { name: "expected_close", label: "Expected close", type: "date" },
      { name: "next_step", label: "Next step", type: "text" },
    ],
    columns: ["name", "counterparty", "stage", "value_amount", "expected_close", "next_step"],
    orderBy: "expected_close",
  },
  partnerships: {
    key: "partnerships",
    table: "partnerships",
    label: "Partnership",
    plural: "Partnerships",
    title: "partner_name",
    stateField: "stage",
    fields: [
      { name: "partner_name", label: "Partner", type: "text", required: true },
      { name: "stage", label: "Stage", type: "select", options: PARTNERSHIP_STAGES },
      { name: "owner_name", label: "Owner", type: "text" },
      { name: "next_step", label: "Next step", type: "text" },
      { name: "description", label: "Description", type: "textarea" },
    ],
    columns: ["partner_name", "stage", "owner_name", "next_step"],
    orderBy: "partner_name",
  },
  kpis: {
    key: "kpis",
    table: "kpis",
    label: "KPI",
    plural: "KPIs",
    title: "name",
    fields: [
      { name: "name", label: "KPI", type: "text", required: true },
      { name: "unit", label: "Unit", type: "text", hint: "For example KES, %, customers." },
      { name: "target_value", label: "Target", type: "number" },
      { name: "direction", label: "Better when", type: "select", options: ["up", "down"] },
    ],
    columns: ["name", "unit", "target_value", "direction"],
    orderBy: "name",
  },
  financials: {
    key: "financials",
    table: "financials",
    label: "Monthly figures",
    plural: "Financials",
    title: "period",
    fields: [
      { name: "period", label: "Month", type: "date", required: true, hint: "Any day in the month; it is stored as that month." },
      { name: "currency", label: "Currency", type: "currency" },
      { name: "revenue", label: "Revenue", type: "money" },
      { name: "expenses", label: "Expenses", type: "money" },
      { name: "cash_balance", label: "Cash at month end", type: "number" },
      { name: "notes", label: "Notes", type: "textarea" },
    ],
    columns: ["period", "revenue", "expenses", "cash_balance", "currency"],
    orderBy: "period",
  },
  risks: {
    key: "risks",
    table: "risks",
    label: "Risk",
    plural: "Risks",
    title: "title",
    stateField: "status",
    fields: [
      { name: "title", label: "Risk", type: "text", required: true },
      { name: "likelihood", label: "Likelihood (1 to 5)", type: "score" },
      { name: "impact", label: "Impact (1 to 5)", type: "score" },
      { name: "owner_name", label: "Owner", type: "text" },
      { name: "mitigation", label: "Mitigation", type: "textarea" },
      { name: "status", label: "Status", type: "select", options: RISK_STATUSES },
    ],
    columns: ["title", "likelihood", "impact", "owner_name", "status"],
    orderBy: "created_at",
  },
} as const satisfies Record<string, Omit<EntitySpec, "key"> & { key: string }>;

export type EntityKey = keyof typeof ENTITIES;
export const ENTITY_KEYS = Object.keys(ENTITIES) as EntityKey[];

export function isEntityKey(value: string): value is EntityKey {
  return value in ENTITIES;
}

export function labelFor(value: string) {
  return value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Builds a validator for one entity from its field specs, turning form strings into database values. */
export function schemaFor(spec: EntitySpec) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of spec.fields) {
    let s: z.ZodType;
    switch (f.type) {
      case "date":
        s = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, `${f.label} must be a date`);
        break;
      case "money":
      case "number":
        s = z.coerce.number().refine((n) => Number.isFinite(n) && (f.type !== "money" || n >= 0), `${f.label} must be a number`);
        break;
      case "score":
        s = z.coerce.number().int().min(1).max(5);
        break;
      case "select":
        s = z.enum(f.options as unknown as [string, ...string[]]);
        break;
      case "currency":
        s = z.enum(CURRENCIES);
        break;
      case "list":
        s = z
          .string()
          .transform((v) => v.split(",").map((x) => x.trim()).filter(Boolean))
          .pipe(z.array(z.string().email("Each email address must be valid")).max(20));
        break;
      default:
        s = z.string().max(f.type === "textarea" ? 5000 : 300);
    }
    shape[f.name] = f.required ? s : s.optional();
  }
  return z.object(shape);
}

/** Reads a form into a plain object, dropping empty optional values so database defaults apply. */
export function formValues(spec: EntitySpec, form: FormData) {
  const out: Record<string, string> = {};
  for (const f of spec.fields) {
    const v = form.get(f.name);
    if (typeof v === "string" && v.trim() !== "") out[f.name] = v.trim();
  }
  return out;
}
