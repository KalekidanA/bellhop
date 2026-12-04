import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";

export const VISITOR_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** CORS headers for an allowed cross-origin caller. Phase 6 adds rate limits on top. */
export function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  if (!origin || !allowed.includes(origin)) return {};
  return { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Allow-Headers": "Content-Type, Last-Event-ID", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
}

/** Looks up a widget by public key; rejects origins outside allowedOrigins (our own app is always allowed). */
export async function loadPublicWidget(publicKey: string, req: Request) {
  const widget = await db.widget.findUnique({
    where: { publicKey },
    select: { id: true, workspaceId: true, allowedOrigins: true },
  });
  if (!widget) return { error: NextResponse.json({ error: "Unknown widget." }, { status: 404 }) };
  const origin = req.headers.get("origin");
  const own = new URL(appUrl()).origin;
  if (origin && origin !== own && widget.allowedOrigins.length && !widget.allowedOrigins.includes(origin)) {
    return { error: NextResponse.json({ error: "This site isn't allowed to use this widget." }, { status: 403 }) };
  }
  return { widget, cors: corsHeaders(origin, widget.allowedOrigins) };
}
