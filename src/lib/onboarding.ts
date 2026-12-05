import "server-only";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";

export type ChecklistStep = { key: string; title: string; body: string; href: string; cta: string; done: boolean };

/** Setup progress, derived from real data (nothing stored). */
export async function getChecklist(workspaceId: string): Promise<ChecklistStep[]> {
  const [credential, sources, widgets, installed, members, invites] = await Promise.all([
    db.aiCredential.count({ where: { workspaceId } }),
    db.knowledgeSource.count({ where: { workspaceId } }),
    db.widget.findMany({ where: { workspaceId }, select: { createdAt: true, updatedAt: true } }),
    // Preview chats come from the dashboard itself, so they don't count as an install.
    db.conversation.count({
      where: { workspaceId, widgetId: { not: null }, NOT: { pageUrl: { startsWith: appUrl() } } },
    }),
    db.membership.count({ where: { workspaceId } }),
    db.invite.count({ where: { workspaceId } }),
  ]);
  const customized = widgets.some((w) => w.updatedAt.getTime() - w.createdAt.getTime() > 1000);
  return [
    { key: "ai", title: "Connect your AI", body: "One click with OpenRouter, or paste a key you already have.", href: "/ai-key", cta: "Connect AI", done: credential > 0 },
    { key: "knowledge", title: "Add your website", body: "Bellhop reads your pages so answers come from your own words.", href: "/knowledge", cta: "Add website", done: sources > 0 },
    { key: "widget", title: "Customize the widget", body: "Pick a color, a name and a greeting that sound like you.", href: "/widget", cta: "Customize", done: customized },
    { key: "install", title: "Install the snippet", body: "Paste one script tag before </body>. Done when the first visitor writes in.", href: "/widget#install", cta: "Get snippet", done: installed > 0 },
    { key: "team", title: "Invite your team", body: "Seats are unlimited, so bring everyone who answers customers.", href: "/team", cta: "Invite", done: members > 1 || invites > 0 },
  ];
}
