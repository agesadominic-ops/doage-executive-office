import { Mail } from "lucide-react";
import { acceptMyInvitation } from "@/app/(auth)/onboarding/actions";
import { Button } from "@/components/ui/button";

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
            <p className="font-semibold text-navy-900">{i.invited_by} invited you to {i.organisation}</p>
            <p className="text-muted">
              As {i.role.toLowerCase()}{i.businesses.length ? `, for ${i.businesses.join(" and ")}` : ""}.
            </p>
          </div>
          <Button type="submit" size={compact ? "sm" : "lg"}>Join</Button>
        </form>
      ))}
    </div>
  );
}
