import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

/**
 * Public key of the widget shown live on the landing page: DEMO_WIDGET_KEY, or in development the seed
 * workspace's first widget. Null hides the demo.
 */
export async function getDemoWidgetKey(): Promise<string | null> {
  const { DEMO_WIDGET_KEY, NODE_ENV } = env();
  if (DEMO_WIDGET_KEY) return DEMO_WIDGET_KEY;
  if (NODE_ENV === "production") return null;
  const widget = await db.widget.findFirst({
    where: { workspace: { memberships: { some: { user: { email: "demo@bellhop.dev" } } } } },
    orderBy: { createdAt: "asc" },
    select: { publicKey: true },
  });
  return widget?.publicKey ?? null;
}
