import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace } from "@/lib/auth";
import { switchWorkspace } from "./actions";
import { ProfileForm, WorkspaceForm } from "./forms";
import { AlertChannels, NotificationSettings } from "./alerts";
import { db } from "@/lib/db";
import { getPlanLimits } from "@/lib/plan";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { workspace, user, membership, memberships } = await getCurrentWorkspace();
  const channels = await db.alertChannel.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, kind: true, target: true, onEscalation: true, onLowConfidence: true, onOfflineMessage: true },
  });
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid max-w-2xl gap-6">
        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-4 text-lg">Workspace</h2>
          <WorkspaceForm name={workspace.name} disabled={!canManage(membership.role)} />
        </section>
        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-4 text-lg">Notifications</h2>
          <NotificationSettings />
        </section>
        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-1 text-lg">Alerts</h2>
          <p className="mb-4 text-sm text-stone">Where to send escalations, low-confidence answers and messages that arrive while nobody is online.</p>
          <AlertChannels channels={channels} manage={canManage(membership.role)} slackAllowed={getPlanLimits(workspace).slackAlerts} />
        </section>
        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-4 text-lg">Profile</h2>
          <p className="mb-3 text-sm text-stone">{user.email}</p>
          <ProfileForm name={user.name ?? ""} />
        </section>
        {memberships.length > 1 && (
          <section className="rounded-xl border border-line bg-card p-5">
            <h2 className="mb-4 text-lg">Switch workspace</h2>
            <ul className="space-y-2">
              {memberships.map((m) => (
                <li key={m.id}>
                  <form action={switchWorkspace} className="flex items-center justify-between text-sm">
                    <input type="hidden" name="workspaceId" value={m.workspaceId} />
                    <span>{m.workspace.name}</span>
                    {m.workspaceId === workspace.id ? (
                      <span className="text-xs text-stone">Current</span>
                    ) : (
                      <button className="text-xs underline underline-offset-2">Switch</button>
                    )}
                  </form>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
