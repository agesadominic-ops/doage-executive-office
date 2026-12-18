import { Mail } from "lucide-react";
import { acceptMyInvitation } from "@/app/(auth)/onboarding/actions";
import { Button } from "@/components/ui/button";

/** "Prova Help and Devicera", or the company's name when no business was picked. */
export function invitedTo(i: { organisation: string; businesses: string[] }) {
  const b = i.businesses;
  if (b.length === 0) return i.organisation;
  return b.length === 1 ? b[0]! : `${b.slice(0, -1).join(", ")} and ${b[b.length - 1]}`;
}

export type MyInvitation = { invitation_id: string; organisation: string; businesses: string[]; role: string; invited_by: string };

/** Open invitations for the signed-in person, each with a Join button. */
export function MyInvitations({ invitations, back, compact = false }: { invitations: MyInvitation[]; back: string; compact?: boolean }) {
  if (invitations.length === 0) return null;
  return (
    <div className="space-y-3">
      {invitations.map((i) => (
        <form key={i.invitation_id} action={acceptMyInvitation}
          className={`flex flex-col gap-3 rounded-xl border border-gold-400 bg-gold-100 p-4 text-left sm:flex-row sm:items-center ${compact ? "" : "shadow-sm"}`}>
          <input type="hidden" name="invitation" value={i.invitation_id} />
          <input type="hidden" name="back" value={back} />
          <Mail className="hidden shrink-0 text-gold-600 sm:block" size={22} />
          <div className="flex-1 text-sm">
            <p className="font-semibold text-navy-900">{i.invited_by} invited you to {invitedTo(i)}</p>
            <p className="text-muted">As {i.role.toLowerCase()}.</p>
          </div>
          <Button type="submit" size={compact ? "sm" : "lg"}>Join {invitedTo(i)}</Button>
        </form>
      ))}
    </div>
  );
}
