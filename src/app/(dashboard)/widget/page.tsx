import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";

export const metadata: Metadata = { title: "Widget" };

export default async function WidgetPage() {
  const { workspace } = await getCurrentWorkspace();
  const widgets = await db.widget.findMany({ where: { workspaceId: workspace.id }, orderBy: { createdAt: "asc" } });
  return (
    <>
      <PageHeader title="Widget" description="Customize your chat bubble and install it on your site." />
      <div className="space-y-4">
        {widgets.map((w) => (
          <section key={w.id} className="rounded-xl border border-line bg-card p-5">
            <div className="flex items-center gap-3">
              <span className="h-4 w-4 rounded-full" style={{ backgroundColor: w.primaryColor }} aria-hidden="true" />
              <h2 className="text-lg">{w.name}</h2>
            </div>
            <p className="mt-3 text-sm text-stone">Paste this before the closing &lt;/body&gt; tag:</p>
            <pre className="mt-2 overflow-x-auto rounded-md border border-line bg-paper p-3 text-xs">
              {`<script src="${appUrl()}/widget.js" data-key="${w.publicKey}" async></script>`}
            </pre>
            <p className="mt-3 text-xs text-stone">Styling and live preview arrive in a later update.</p>
          </section>
        ))}
      </div>
    </>
  );
}
