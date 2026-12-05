import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { canAddWidget, getPlanLimits, widgetActive } from "@/lib/plan";
import { badgeShown } from "@/lib/widget-config";
import { AddWidget, WidgetEditor } from "./widget-editor";
import { loadBrand } from "@/lib/agency/branding";

export const metadata: Metadata = { title: "Widget" };

export default async function WidgetPage() {
  const { workspace, membership } = await getCurrentWorkspace();
  const widgets = await db.widget.findMany({ where: { workspaceId: workspace.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const limits = getPlanLimits(workspace);
  const canRemoveBadge = limits.removeBadge;
  const brand = await loadBrand(workspace.id);
  const manager = canManage(membership.role);
  return (
    <>
      <PageHeader title="Widget" description="Customize your chat bubble, preview it live, and install it on your site.">
        {manager && <AddWidget allowed={canAddWidget(limits, widgets.length)} />}
      </PageHeader>
      <div className="space-y-10">
        {widgets.map((w, i) => (
          <WidgetEditor
            key={w.id}
            snippet={`<script src="${appUrl()}/widget.js" data-key="${w.publicKey}" async></script>`}
            installAnchor={i === 0}
            canEdit={manager}
            canDelete={manager && widgets.length > 1}
            paused={!widgetActive(limits, i)}
            canRemoveBadge={canRemoveBadge}
            brand={{ name: brand.name, whiteLabel: brand.whiteLabel }}
            widget={{
              id: w.id,
              publicKey: w.publicKey,
              name: w.name,
              botName: w.botName,
              botAvatarUrl: w.botAvatarUrl ?? "",
              primaryColor: w.primaryColor,
              greeting: w.greeting,
              systemPrompt: w.systemPrompt ?? "",
              quickQuestions: w.quickQuestions.join("\n"),
              starter: w.starter ?? "",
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
