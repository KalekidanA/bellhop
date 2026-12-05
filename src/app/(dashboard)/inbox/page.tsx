import type { Metadata } from "next";
import { getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { isInboxFilter, listConversations } from "@/lib/inbox";
import { Inbox } from "./inbox";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { workspace, user } = await getCurrentWorkspace();
  const sp = await searchParams;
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
