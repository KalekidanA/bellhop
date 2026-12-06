import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace, stepUpNeeded } from "@/lib/auth";
import { StepUpCard } from "@/components/step-up";
import { db } from "@/lib/db";
import { changeRole, removeMember, revokeInvite } from "./actions";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "Team" };

const roleLabel = { OWNER: "Owner", ADMIN: "Admin", AGENT: "Agent" } as const;

export default async function TeamPage() {
  const { workspace, membership: me } = await getCurrentWorkspace();
  const [members, invites] = await Promise.all([
    db.membership.findMany({
      where: { workspaceId: workspace.id },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.invite.findMany({
      where: { workspaceId: workspace.id, acceptedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const manager = canManage(me.role);
  const needStepUp = manager && (await stepUpNeeded());

  return (
    <>
      <PageHeader title="Team" description="Everyone here can answer chats from the shared inbox." />
      <div className="space-y-6">
        {manager && (needStepUp ? <StepUpCard next="/team" what="who can see your chats" autoFocus={false} /> : <InviteForm />)}
        <section className="rounded-xl border border-line bg-card">
          <h2 className="border-b border-line px-5 py-3 text-lg">Members ({members.length})</h2>
          <ul className="divide-y divide-line">
            {members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{m.user.name ?? m.user.email}</p>
                  <p className="truncate text-xs text-stone">{m.user.email}</p>
                </div>
                <div className="flex items-center gap-2">
                  {me.role === "OWNER" && m.role !== "OWNER" ? (
                    <form action={changeRole} className="flex items-center gap-2">
                      <input type="hidden" name="id" value={m.id} />
                      <input type="hidden" name="role" value={m.role === "ADMIN" ? "AGENT" : "ADMIN"} />
                      <span className="text-xs text-stone">{roleLabel[m.role]}</span>
                      <button className="text-xs underline underline-offset-2">
                        Make {m.role === "ADMIN" ? "agent" : "admin"}
                      </button>
                    </form>
                  ) : (
                    <span className="text-xs text-stone">{roleLabel[m.role]}</span>
                  )}
                  {manager && m.id !== me.id && m.role !== "OWNER" && (me.role === "OWNER" || m.role === "AGENT") && (
                    <form action={removeMember}>
                      <input type="hidden" name="id" value={m.id} />
                      <button className="text-xs text-ember underline underline-offset-2">Remove</button>
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
        {invites.length > 0 && (
          <section className="rounded-xl border border-line bg-card">
            <h2 className="border-b border-line px-5 py-3 text-lg">Pending invites</h2>
            <ul className="divide-y divide-line">
              {invites.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                  <span className="truncate">
                    {i.email} <span className="text-xs text-stone">· {roleLabel[i.role]}</span>
                  </span>
                  {manager && (
                    <form action={revokeInvite}>
                      <input type="hidden" name="id" value={i.id} />
                      <button className="text-xs text-ember underline underline-offset-2">Revoke</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
