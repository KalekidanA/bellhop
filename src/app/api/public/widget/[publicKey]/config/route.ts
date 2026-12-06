import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { corsHeaders, loadPublicWidget, originAllowed, originRejected, preflight, rateLimit } from "@/lib/public-widget";
import { widgetConfig } from "@/lib/widget-config";
import { getCachedConfig, setCachedConfig } from "@/lib/widget-config-cache";

export async function OPTIONS(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  return preflight(req, (await ctx.params).publicKey);
}

// Browsers may reuse it for 60s; never shared caches (the CORS header differs per site).
const CACHE = "private, max-age=60";

// Appearance + availability for the embedded widget. Never includes anything secret.
export async function GET(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  const { publicKey } = await ctx.params;
  const host = req.headers.get("host");
  const origin = req.headers.get("origin");
  const hit = getCachedConfig(publicKey, host);
  if (hit) {
    if (!originAllowed(origin, hit.allowedOrigins)) return originRejected();
    const cors = corsHeaders(origin, hit.allowedOrigins);
    return rateLimit(req, "config", cors) ?? NextResponse.json(hit.config, { headers: { ...cors, "Cache-Control": CACHE } });
  }
  const found = await loadPublicWidget(publicKey, req);
  if (found.error) return found.error;
  const limited = rateLimit(req, "config", found.cors);
  if (limited) return limited;
  const widget = await db.widget.findUniqueOrThrow({ where: { id: found.widget.id }, include: { workspace: true } });
  const config = await widgetConfig(widget);
  setCachedConfig(publicKey, host, found.widget.allowedOrigins, config);
  return NextResponse.json(config, { headers: { ...found.cors, "Cache-Control": CACHE } });
}
