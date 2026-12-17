import { assignableRoles, ROLES, type RoleKey } from "@doage/core";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { FEATURES, requireOffice, requirePermission } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { formatDateTime } from "@/lib/utils";
import { decideRequest } from "../../access/actions";
import { changeRole, inviteMember, removeMember, revokeInvitation, setBusinessAccess, setMemberFeature, setMemberStatus } from "./actions";

export const metadata = { title: "Team and access" };

type Invitation = { id: string; email: string; created_at: string; expires_at: string; accepted_at: string | null; revoked_at: string | null; delivery_status: string; delivery_error: string | null; roles: { key: string } | null };

export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  requirePermission(office, "members.manage", "/today");
  const db = office.supabase;
  const [people, { data: invitations }, { data: bizMembers }, { data: grants }, { data: featureRows }] = await Promise.all([
    listPeople(office),
    db.from("invitations").select("id, email, created_at, expires_at, accepted_at, revoked_at, delivery_status, delivery_error, roles(key)").eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(50).returns<Invitation[]>(),
    db.from("business_members").select("business_id, membership_id").eq("org_id", office.org.id),
    db.from("access_grants").select("grantee_membership_id, resource_id, permissions").eq("org_id", office.org.id).eq("resource_type", "business"),
    db.from("member_features").select("membership_id, feature").eq("org_id", office.org.id),
  ]);
  const { data: requestRows } = await db.from("feature_requests").select("id, membership_id, feature, note, created_at").eq("org_id", office.org.id)
    .eq("status", "pending").order("created_at").returns<{ id: string; membership_id: string; feature: string; note: string | null; created_at: string }[]>();
  const requests = requestRows ?? [];
  const { data: usageData } = await db.rpc("my_usage", { p_org: office.org.id });
  const plan = (usageData ?? null) as { limits: Record<string, number>; usage: Record<string, number> } | null;
  const limitLines = plan ? ([["seats", "people"], ["storage_mb", "MB of files"], ["reviews_month", "AI reviews this month"]] as const)
    .filter(([k]) => plan.limits[k] != null).map(([k, label]) => ({ k, label, used: Number(plan.usage[k] ?? 0), max: Number(plan.limits[k]) })) : [];
  const openInvites = (invitations ?? []).filter((i) => !i.accepted_at && !i.revoked_at && new Date(i.expires_at) > new Date()).length;
  const acceptedInvites = (invitations ?? []).filter((i) => i.accepted_at).length;
  const hasFeature = (membershipId: string, feature: string) => (featureRows ?? []).some((f) => f.membership_id === membershipId && f.feature === feature);
  const roles = assignableRoles(office.membership.role);

  const accessLevel = (membershipId: string, businessId: string) => {
    if ((bizMembers ?? []).some((m) => m.membership_id === membershipId && m.business_id === businessId)) return "member";
    const g = (grants ?? []).find((x) => x.grantee_membership_id === membershipId && x.resource_id === businessId);
    if (!g) return "none";
    return g.permissions.includes("business.edit") ? "edit" : "view";
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Administration</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Team and access</h1>
        <p className="mt-1 text-sm text-muted">People see only what their role and grants allow. Assistants start with no access at all. Changes here ask for a fresh authenticator code.</p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "People", value: people.filter((p) => p.status === "active").length },
          { label: "Invitations waiting", value: openInvites },
          { label: "Invitations accepted", value: acceptedInvites },
          { label: "Access requests", value: requests.length, warn: requests.length > 0 },
        ].map((x) => (
          <Card key={x.label} className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted">{x.label}</p>
            <p className={`mt-1 font-display text-4xl font-semibold leading-none sm:text-3xl ${x.warn ? "text-warning" : "text-navy-900"}`}>{x.value}</p>
          </Card>
        ))}
      </div>

      {limitLines.length ? (
        <p className="text-sm text-muted">
          Your company&apos;s limits:{" "}
          {limitLines.map((l, i) => (
            <span key={l.k} className={l.used >= l.max ? "font-medium text-danger" : undefined}>{i ? " · " : ""}{l.used} of {l.max} {l.label}</span>
          ))}
        </p>
      ) : null}

      {requests.length ? (
        <Card id="requests">
          <CardHeader title="Access requests" description="People asking to use one of your private features." />
          <CardBody>
            <ul className="divide-y divide-line/60">
              {requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">{people.find((p) => p.membershipId === r.membership_id)?.name ?? "Someone"} <span className="font-normal text-muted">asks for</span> {FEATURES.find((f) => f.key === r.feature)?.label ?? r.feature}</p>
                    {r.note ? <p className="text-sm text-muted">&ldquo;{r.note}&rdquo;</p> : null}
                  </div>
                  <form action={decideRequest} className="flex gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <Button type="submit" name="approve" value="1" size="sm">Approve</Button>
                    <Button type="submit" name="approve" value="0" size="sm" variant="outline">Decline</Button>
                  </form>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="People" description={`${people.length} in ${office.org.name}`} />
        <CardBody className="space-y-6">
          {people.map((p) => {
            const self = p.userId === office.user.id;
            const roleKey = p.roleKey as RoleKey;
            const viewAll = ROLES[roleKey]?.permissions.includes("business.view_all");
            return (
              <div key={p.membershipId} className="rounded-lg border border-line p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{p.name} {self ? <span className="text-xs text-muted">(you)</span> : null}</p>
                    <p className="text-sm text-muted">{p.email}</p>
                    <div className="mt-1 flex gap-1">
                      <Badge>{ROLES[roleKey]?.name ?? p.roleKey}</Badge>
                      {p.status === "suspended" ? <Badge tone="bad">Suspended</Badge> : null}
                    </div>
                  </div>
                  {!self ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {roles.includes(roleKey) ? (
                        <form action={changeRole} className="flex gap-1">
                          <input type="hidden" name="membership_id" value={p.membershipId} />
                          <label className="sr-only" htmlFor={`role-${p.membershipId}`}>Role</label>
                          <select id={`role-${p.membershipId}`} name="role" defaultValue={roleKey} className="h-10 sm:h-8 rounded-md border border-line bg-white px-2 text-xs">
                            {roles.map((r) => <option key={r} value={r}>{ROLES[r].name}</option>)}
                          </select>
                          <Button size="sm" variant="outline" type="submit">Change role</Button>
                        </form>
                      ) : null}
                      <form action={setMemberStatus}>
                        <input type="hidden" name="membership_id" value={p.membershipId} />
                        <input type="hidden" name="status" value={p.status === "active" ? "suspended" : "active"} />
                        <Button size="sm" variant="outline" type="submit">{p.status === "active" ? "Suspend" : "Restore"}</Button>
                      </form>
                      <form action={removeMember}>
                        <input type="hidden" name="membership_id" value={p.membershipId} />
                        <Button size="sm" variant="danger" type="submit">Remove</Button>
                      </form>
                    </div>
                  ) : null}
                </div>
                {!self && !viewAll ? (
                  <div className="mt-4 border-t border-line pt-3">
                    <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Business access</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {office.businesses.map((b) => (
                        <form key={b.id} action={setBusinessAccess} className="flex items-center justify-between gap-2 text-sm">
                          <input type="hidden" name="membership_id" value={p.membershipId} />
                          <input type="hidden" name="business_id" value={b.id} />
                          <span className="truncate">{b.name}</span>
                          <span className="flex gap-1">
                            <label className="sr-only" htmlFor={`acc-${p.membershipId}-${b.id}`}>Access to {b.name}</label>
                            <select id={`acc-${p.membershipId}-${b.id}`} name="level" defaultValue={accessLevel(p.membershipId, b.id)} className="h-10 sm:h-8 rounded-md border border-line bg-white px-2 text-xs">
                              <option value="none">No access</option>
                              <option value="view">View (grant)</option>
                              <option value="edit">View and edit (grant)</option>
                              <option value="member">Business member (role rights)</option>
                            </select>
                            <button type="submit" className="h-10 sm:h-8 rounded-md border border-line px-2 text-xs hover:bg-navy-50">Save</button>
                          </span>
                        </form>
                      ))}
                    </div>
                  </div>
                ) : null}
                {!self && !(ROLES[roleKey]?.permissions.includes("decisions.approve") || roleKey === "owner") ? (
                  <div className="mt-4 border-t border-line pt-3">
                    <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Private features</p>
                    <p className="mb-2 text-xs text-muted">Hidden from this person unless you switch them on.</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {FEATURES.filter((f) => office.offers(f.key)).map((f) => {
                        const on = hasFeature(p.membershipId, f.key);
                        return (
                          <form key={f.key} action={setMemberFeature} className="flex items-center justify-between gap-2 text-sm">
                            <input type="hidden" name="membership_id" value={p.membershipId} />
                            <input type="hidden" name="feature" value={f.key} />
                            <input type="hidden" name="on" value={on ? "0" : "1"} />
                            <span className="truncate">{f.label}</span>
                            <button type="submit" aria-pressed={on}
                              className={on ? "h-10 sm:h-8 rounded-md bg-navy-900 px-3 text-xs font-medium text-ivory-50" : "h-10 sm:h-8 rounded-md border border-line px-3 text-xs hover:bg-navy-50"}>
                              {on ? "Shared" : "Share"}
                            </button>
                          </form>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Invite someone" description="They receive an email link that works only for this address and expires in 7 days." />
        <CardBody>
          <form action={inviteMember} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email" htmlFor="invite-email"><Input id="invite-email" name="email" type="email" required /></Field>
              <Field label="Role" htmlFor="invite-role" hint="Assistant: no access until you grant it below.">
                <Select id="invite-role" name="role" defaultValue="assistant">
                  {roles.map((r) => <option key={r} value={r}>{ROLES[r].name}: {ROLES[r].description}</option>)}
                </Select>
              </Field>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Business access</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {office.businesses.map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
                    <span className="truncate">{b.name}</span>
                    <span className="flex items-center gap-3">
                      <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="business_ids" value={b.id} /> Member</label>
                      <label className="sr-only" htmlFor={`grant-${b.id}`}>Grant on {b.name}</label>
                      <select id={`grant-${b.id}`} name={`grant_${b.id}`} defaultValue="" className="h-7 rounded border border-line bg-white px-1 text-xs">
                        <option value="">No grant</option>
                        <option value="view">View</option>
                        <option value="edit">View and edit</option>
                      </select>
                    </span>
                  </div>
                ))}
              </div>
            </fieldset>
            <Button type="submit">Send invitation</Button>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Invitations" />
        <CardBody>
          {(invitations ?? []).length === 0 ? <EmptyState title="No invitations yet" /> : (
            <ul className="divide-y divide-line text-sm">
              {invitations!.map((i) => {
                const state = i.accepted_at ? "Accepted" : i.revoked_at ? "Revoked" : new Date(i.expires_at) < new Date() ? "Expired" : "Pending";
                return (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {i.email} <span className="text-muted">· {ROLES[(i.roles?.key ?? "viewer") as RoleKey]?.name} · sent {formatDateTime(i.created_at, office.profile.timezone)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge tone={state === "Accepted" ? "good" : state === "Pending" ? "neutral" : "warn"}>{state}</Badge>
                      {state === "Pending" ? <Badge tone={i.delivery_status === "failed" ? "bad" : i.delivery_status === "sent" ? "good" : "gold"}>Email {i.delivery_status}</Badge> : null}
                      {state === "Pending" ? (
                        <form action={revokeInvitation}>
                          <input type="hidden" name="id" value={i.id} />
                          <Button size="sm" variant="outline" type="submit">Revoke</Button>
                        </form>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
