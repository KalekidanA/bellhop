import type { Metadata } from "next";
import Link from "next/link";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { getInvite } from "../actions";
import { AcceptForm, SignupAcceptForm } from "./forms";

export const metadata: Metadata = { title: "Join your team", robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await getInvite(token);
  if (!invite) {
    return (
      <div className="space-y-3">
        <h1 className="text-2xl">Invite not found</h1>
        <p className="text-sm text-stone">It may have expired or already been used. Ask your teammate for a new one.</p>
      </div>
    );
  }
  const session = await getSession();
  const heading = <h1 className="text-2xl">Join {invite.workspace.name}</h1>;

  if (session) {
    if (session.user.email !== invite.email) {
      return (
        <div className="space-y-3">
          {heading}
          <p className="text-sm text-stone">
            This invite is for {invite.email}, but you&apos;re signed in as {session.user.email}. Log out and open the
            link again.
          </p>
        </div>
      );
    }
    return (
      <div className="space-y-4">
        {heading}
        <AcceptForm token={token} />
      </div>
    );
  }

  const hasAccount = await db.user.findUnique({ where: { email: invite.email }, select: { id: true } });
  if (hasAccount) {
    return (
      <div className="space-y-4">
        {heading}
        <p className="text-sm text-stone">Log in as {invite.email} to accept.</p>
        <Link
          href={`/login?next=/invite/${token}`}
          className="block rounded-md bg-ember px-4 py-2 text-center text-sm font-medium text-white"
        >
          Log in to accept
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {heading}
      <p className="text-sm text-stone">Create your account for {invite.email}.</p>
      <SignupAcceptForm token={token} />
    </div>
  );
}
