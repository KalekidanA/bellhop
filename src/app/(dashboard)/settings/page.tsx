import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace, stepUpNeeded } from "@/lib/auth";
import { StepUpCard } from "@/components/step-up";
import { setWeeklySummary, switchWorkspace } from "./actions";
import { DeleteWorkspaceForm, ProfileForm, WorkspaceForm } from "./forms";
import { deleteBlocker } from "@/lib/workspace-delete-rules";
import { AlertChannels, NotificationSettings } from "./alerts";
import { SavedReplies } from "./saved-replies";
import { db } from "@/lib/db";
import { getPlanLimits } from "@/lib/plan";
import { PhoneApp } from "@/components/pwa";
import { vapidConfig } from "@/lib/push/push";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { workspace, user, membership, memberships } = await getCurrentWorkspace();
  const isOwner = membership.role === "OWNER";
  const needStepUp = (canManage(membership.role) || isOwner) && (await stepUpNeeded());
  const [channels, savedReplies, clientCount] = await Promise.all([
    db.alertChannel.findMany({
      where: { workspaceId: workspace.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, kind: true, target: true, onEscalation: true, onLowConfidence: true, onOfflineMessage: true },
    }),
    db.savedReply.findMany({ where: { workspaceId: workspace.id }, orderBy: { title: "asc" }, select: { id: true, title: true, content: true } }),
    isOwner ? db.workspace.count({ where: { agencyId: workspace.id } }) : 0,
  ]);
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid max-w-2xl gap-6">
        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-4 text-lg">Workspace</h2>
          <WorkspaceForm name={workspace.name} disabled={!canManage(membership.role)} />
        </section>
        <section id="phone" className="scroll-mt-6 rounded-xl border border-line bg-card p-5">
          <h2 className="mb-1 text-lg">Phone inbox</h2>
          <p className="mb-4 text-sm text-stone">Answer chats from your phone like an app, with notifications. No app store needed.</p>
          <PhoneApp vapidPublicKey={vapidConfig()?.publicKey ?? null} />
        </section>
        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-4 text-lg">Notifications</h2>
          <NotificationSettings />
        </section>
        {canManage(membership.role) && (
          <section id="weekly" className="scroll-mt-6 rounded-xl border border-line bg-card p-5">
            <h2 className="mb-1 text-lg">Weekly summary</h2>
            <p className="mb-4 text-sm text-stone">
              Every Monday: how many chats the AI answered, how many went to your team, what people asked most, and one question the AI couldn&apos;t answer yet.
            </p>
            <form action={setWeeklySummary} className="flex flex-wrap items-center gap-3 text-sm">
              <input type="hidden" name="on" value={membership.weeklySummary ? "0" : "1"} />
              <span>{membership.weeklySummary ? "On: you get it by email." : "Off: you don't get it."}</span>
              <button className="rounded-md border border-line px-3 py-1.5 hover:border-stone">{membership.weeklySummary ? "Turn off" : "Turn on"}</button>
            </form>
          </section>
        )}
        <section id="saved-replies" className="scroll-mt-6 rounded-xl border border-line bg-card p-5">
          <h2 className="mb-1 text-lg">Saved replies</h2>
          <p className="mb-4 text-sm text-stone">Answers your team sends often. In the inbox, type / in the reply box to pick one. Shared with everyone on the team.</p>
          <SavedReplies replies={savedReplies} />
        </section>
        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-1 text-lg">Alerts</h2>
          <p className="mb-4 text-sm text-stone">Where to send escalations, low-confidence answers and messages that arrive while nobody is online.</p>
          {canManage(membership.role) && needStepUp && (
            <div className="mb-4">
              <StepUpCard next="/settings" what="where your alerts go" autoFocus={false} />
            </div>
          )}
          <AlertChannels channels={channels} manage={canManage(membership.role) && !needStepUp} slackAllowed={getPlanLimits(workspace).slackAlerts} />
        </section>
        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-4 text-lg">Profile</h2>
          <p className="mb-3 text-sm text-stone">{user.email}</p>
          <ProfileForm name={user.name ?? ""} />
        </section>
        <section id="two-step" className="scroll-mt-6 rounded-xl border border-line bg-card p-5">
          <h2 className="mb-1 text-lg">Two-step login</h2>
          <p className="mb-3 text-sm text-stone">
            {user.totpEnabledAt
              ? "On. You sign in with your password and a code from your authenticator app."
              : "Off. Add a code from your phone to sign-ins so a leaked password isn't enough."}
          </p>
          <Link href="/security" className="text-sm font-medium text-ember underline-offset-2 hover:underline">
            {user.totpEnabledAt ? "Manage two-step login" : "Set up two-step login"}
          </Link>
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
        {isOwner && (
          <section id="delete" className="scroll-mt-6 rounded-xl border border-line bg-card p-5">
            <h2 className="mb-1 text-lg">Delete workspace</h2>
            <p className="mb-4 text-sm text-stone">
              Deletes {workspace.name} for everyone: chats, knowledge, widgets, AI key, team access and settings. The chat stops working on your website. This can&apos;t be undone.
            </p>
            {needStepUp ? (
              <StepUpCard next="/settings#delete" what="your workspace" autoFocus={false} />
            ) : (
            <DeleteWorkspaceForm
              name={workspace.name}
              blocker={deleteBlocker({ stripeSubscriptionId: workspace.stripeSubscriptionId, subscriptionStatus: workspace.subscriptionStatus, clientCount })}
            />
            )}
          </section>
        )}
      </div>
    </>
  );
}
