import type { Metadata } from "next";
import { getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { isInboxFilter, listConversations } from "@/lib/inbox";
import { Inbox } from "./inbox";
import { switchWorkspace } from "../settings/actions";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { workspace, user, memberships } = await getCurrentWorkspace();
  const sp = await searchParams;
  // A push notification about another of the user's workspaces: offer to switch to it.
  const other = sp.w && sp.w !== workspace.id ? memberships.find((m) => m.workspaceId === sp.w) : undefined;
  if (other)
    return (
      <form action={switchWorkspace} className="mx-auto mt-16 max-w-sm space-y-4 rounded-xl border border-line bg-card p-6 text-center">
        <input type="hidden" name="workspaceId" value={other.workspaceId} />
        <input type="hidden" name="c" value={sp.c ?? ""} />
        <p className="text-sm">
          This chat is in <strong>{other.workspace.name}</strong>. You&apos;re looking at {workspace.name}.
        </p>
        <button className="min-h-11 w-full rounded-md bg-ink px-4 text-sm font-medium text-paper">Open it in {other.workspace.name}</button>
      </form>
    );
  const filter = isInboxFilter(sp.f) ? sp.f : "needs_human";
  const mine = sp.mine === "1";
  const [conversations, members, savedReplies] = await Promise.all([
    listConversations(workspace.id, filter, mine ? user.id : null),
    db.membership.findMany({
      where: { workspaceId: workspace.id },
      select: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.savedReply.findMany({ where: { workspaceId: workspace.id }, orderBy: { title: "asc" }, select: { id: true, title: true, content: true } }),
  ]);
  return (
    <Inbox
      me={user.id}
      initialFilter={filter}
      initialMine={mine}
      initialList={conversations}
      initialSelected={sp.c ?? null}
      members={members.map((m) => ({ id: m.user.id, name: m.user.name ?? m.user.email }))}
      myName={user.name ?? null}
      savedReplies={savedReplies}
    />
  );
}
