import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { getPlanLimits } from "@/lib/plan";
import { badgeShown } from "@/lib/widget-config";
import { WidgetEditor } from "./widget-editor";

export const metadata: Metadata = { title: "Widget" };

export default async function WidgetPage() {
  const { workspace, membership } = await getCurrentWorkspace();
  const widgets = await db.widget.findMany({ where: { workspaceId: workspace.id }, orderBy: { createdAt: "asc" } });
  const canRemoveBadge = getPlanLimits(workspace).removeBadge;
  return (
    <>
      <PageHeader title="Widget" description="Customize your chat bubble, preview it live, and install it on your site." />
      <div className="space-y-10">
        {widgets.map((w) => (
          <WidgetEditor
            key={w.id}
            snippet={`<script src="${appUrl()}/widget.js" data-key="${w.publicKey}" async></script>`}
            canEdit={canManage(membership.role)}
            canRemoveBadge={canRemoveBadge}
            widget={{
              id: w.id,
              publicKey: w.publicKey,
              name: w.name,
              botName: w.botName,
              botAvatarUrl: w.botAvatarUrl ?? "",
              primaryColor: w.primaryColor,
              greeting: w.greeting,
              systemPrompt: w.systemPrompt ?? "",
              allowedOrigins: w.allowedOrigins.join("\n"),
              offlineEmailCapture: w.offlineEmailCapture,
              showBadge: badgeShown(w, workspace),
            }}
          />
        ))}
      </div>
    </>
  );
}
