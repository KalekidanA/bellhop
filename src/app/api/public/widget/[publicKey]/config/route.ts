import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { loadPublicWidget, preflight, rateLimit } from "@/lib/public-widget";
import { widgetConfig } from "@/lib/widget-config";

export async function OPTIONS(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  return preflight(req, (await ctx.params).publicKey);
}

// Appearance + availability for the embedded widget. Never includes anything secret.
export async function GET(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  const { publicKey } = await ctx.params;
  const found = await loadPublicWidget(publicKey, req);
  if (found.error) return found.error;
  const limited = rateLimit(req, "config", found.cors);
  if (limited) return limited;
  const widget = await db.widget.findUniqueOrThrow({ where: { id: found.widget.id }, include: { workspace: true } });
  return NextResponse.json(await widgetConfig(widget), { headers: { ...found.cors, "Cache-Control": "no-store" } });
}
