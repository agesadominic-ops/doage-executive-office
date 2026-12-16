/**
 * Permission catalogue and system roles.
 * This mirrors packages/db/migrations/0005_reference_data.sql; the database is the
 * authority (RLS enforces it), and a test in packages/db fails if the two drift.
 * The app uses this copy to decide what to show, never to grant access.
 */
export const PERMISSIONS = {
  "org.owner": "Owner rights, including assigning the owner role",
  "org.admin": "Change organisation settings, branding and integrations",
  "org.billing": "Manage plan and billing",
  "members.manage": "Invite people, change roles and grants",
  "audit.read": "Read the audit log",
  "business.create": "Create businesses",
  "business.delete": "Delete businesses",
  "business.view_all": "See every business in the organisation",
  "business.view": "See one business (grant)",
  "business.edit": "Change records in businesses you can see",
  "agenda.manage": "Create and update action items",
  "mail.read": "Read mail in permitted accounts",
  "mail.draft": "Draft mail in permitted accounts",
  "mail.send_approved": "Send mail that a human has approved",
  "calendar.manage": "Manage permitted calendars",
  "booking.create": "Create bookings",
  "tasks.manage": "Manage tasks",
  "briefs.prepare": "Prepare meeting briefs",
  "decisions.approve": "Approve, reject or defer decisions",
  "agents.configure": "Configure AI agents and their permissions",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

/** Permissions an AI agent may never hold, whatever its configuration. */
export const HUMAN_ONLY_PERMISSIONS: readonly Permission[] = [
  "org.owner",
  "org.admin",
  "org.billing",
  "members.manage",
  "audit.read",
  "business.create",
  "business.delete",
  "mail.send_approved",
  "decisions.approve",
  "agents.configure",
];

export type RoleKey = "owner" | "admin" | "executive" | "assistant" | "member" | "viewer";

export const ROLES: Record<RoleKey, { name: string; description: string; requiresMfa: boolean; permissions: readonly Permission[] }> = {
  owner: { name: "Owner", description: "Full control of the organisation", requiresMfa: true, permissions: ALL_PERMISSIONS },
  admin: {
    name: "Admin",
    description: "Users, roles, settings; no access to others' mail unless granted",
    requiresMfa: true,
    permissions: ["org.admin", "members.manage", "audit.read", "business.create", "business.view_all", "business.edit", "agenda.manage", "agents.configure"],
  },
  executive: {
    name: "Executive",
    description: "Runs their own office: mail, calendar, agenda, agents, decisions",
    requiresMfa: true,
    permissions: [
      "business.create", "business.view_all", "business.edit", "agenda.manage", "mail.read", "mail.draft",
      "mail.send_approved", "calendar.manage", "booking.create", "tasks.manage", "briefs.prepare",
      "decisions.approve", "agents.configure",
    ],
  },
  assistant: { name: "Assistant", description: "Nothing by default; only what grants give", requiresMfa: false, permissions: [] },
  member: { name: "Member", description: "Works inside the businesses they are added to", requiresMfa: false, permissions: ["business.edit", "agenda.manage", "tasks.manage"] },
  viewer: { name: "Viewer", description: "Read-only inside the businesses they are added to", requiresMfa: false, permissions: [] },
};

export const ROLE_KEYS = Object.keys(ROLES) as RoleKey[];

/** Permissions a human assistant can be granted on one business. */
export const BUSINESS_GRANT_PERMISSIONS: readonly Permission[] = ["business.view", "business.edit"];

export function isRoleKey(value: unknown): value is RoleKey {
  return typeof value === "string" && value in ROLES;
}

export function roleHas(role: RoleKey, permission: Permission): boolean {
  return ROLES[role].permissions.includes(permission);
}

/** Roles a person holding `actor` may assign to someone else. */
export function assignableRoles(actor: RoleKey): RoleKey[] {
  if (roleHas(actor, "org.owner")) return [...ROLE_KEYS];
  if (roleHas(actor, "members.manage")) return ROLE_KEYS.filter((r) => r !== "owner");
  return [];
}
