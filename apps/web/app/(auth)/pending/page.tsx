import { redirect } from "next/navigation";
import { Hourglass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MyInvitations, type MyInvitation } from "@/components/office/my-invitations";
import { getSession } from "@/lib/context";
import { signOut } from "../login/actions";

export const metadata = { title: "Waiting for approval" };

export default async function PendingPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  const { data } = await session.supabase.rpc("my_organisations");
  const orgs = (data ?? []) as { org_id: string; name: string; status: string }[];
  if (orgs.some((o) => o.status === "active")) redirect("/today");
  if (orgs.length === 0) redirect("/onboarding");
  const { data: invited } = await session.supabase.rpc("my_invitations");
  const invitations = (invited ?? []) as MyInvitation[];
  const declined = orgs.every((o) => o.status === "declined" || o.status === "closed");
  const suspended = orgs.some((o) => o.status === "suspended");

  return (
    <div className="space-y-6 text-center">
      <div className="mx-auto grid size-16 place-items-center rounded-full bg-gold-100 text-gold-600"><Hourglass size={28} /></div>
      <div>
        <h1 className="text-3xl font-semibold text-navy-900">
          {declined ? "This sign-up was not approved" : suspended ? "Your office is paused" : "Almost there"}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {declined
            ? "Please contact the DOAGE team if you think this is a mistake."
            : suspended
              ? "Access to your office has been paused. Please contact the DOAGE team."
              : `Thanks for signing up ${orgs[0]!.name}. Every new office is checked by our team before it opens. You'll get a message as soon as it's ready, usually within a working day.`}
        </p>
      </div>
      <MyInvitations invitations={invitations} back="/pending" />
      <form action={signOut}>
        <Button type="submit" variant="outline" className="w-full">Sign out</Button>
      </form>
    </div>
  );
}
