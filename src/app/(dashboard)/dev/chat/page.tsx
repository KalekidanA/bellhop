import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { DevChat } from "./dev-chat";

// Dev-only stand-in for the Phase 6 widget: talks to the public message + SSE routes.
export default async function DevChatPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const { workspace } = await getCurrentWorkspace();
  const widget = await db.widget.findFirst({ where: { workspaceId: workspace.id }, orderBy: { createdAt: "asc" } });
  if (!widget) notFound();
  return (
    <>
      <PageHeader title="Chat test (dev)" description="Plays the visitor through the public widget API, with agent controls." />
      <DevChat publicKey={widget.publicKey} />
    </>
  );
}
