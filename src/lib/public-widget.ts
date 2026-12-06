import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { getPlanLimits, widgetActive } from "@/lib/plan";
import { clientIpFrom, namedLimiter } from "@/lib/rate-limit";
import { customHostFor } from "@/lib/agency/custom-host";
import { hostServesWorkspace } from "@/lib/agency/hostnames";
import { agencyContextFor } from "@/lib/agency/context";

export const VISITOR_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * CORS for the public widget API. An empty allowedOrigins means "any site" (zero-setup install);
 * once the workspace lists origins, only those get CORS headers (and loadPublicWidget 403s the rest).
 */
export function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  if (!origin || (allowed.length && !allowed.includes(origin))) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
    "Access-Control-Allow-Headers": "Content-Type, Last-Event-ID",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "600",
  };
}

/** Shared OPTIONS handler for the public widget routes. */
export async function preflight(req: Request, publicKey: string) {
  const w = await db.widget.findUnique({ where: { publicKey }, select: { allowedOrigins: true } });
  return new Response(null, { status: 204, headers: w ? corsHeaders(req.headers.get("origin"), w.allowedOrigins) : {} });
}

/** Our own app is always allowed; otherwise a non-empty allowedOrigins must list the origin. */
export function originAllowed(origin: string | null, allowed: string[]) {
  return !origin || origin === new URL(appUrl()).origin || !allowed.length || allowed.includes(origin);
}

export const originRejected = () => NextResponse.json({ error: "This site isn't allowed to use this widget." }, { status: 403 });

/** Looks up a widget by public key; rejects origins outside a non-empty allowedOrigins (our own app is always allowed). */
export async function loadPublicWidget(publicKey: string, req: Request) {
  if (publicKey.length > 64) return { error: NextResponse.json({ error: "Unknown widget." }, { status: 404 }) };
  if (Number(req.headers.get("content-length") ?? 0) > 32_000) return { error: NextResponse.json({ error: "Request too large." }, { status: 413 }) };
  const widget = await db.widget.findUnique({
    where: { publicKey },
    select: { id: true, workspaceId: true, allowedOrigins: true, createdAt: true, workspace: { select: { plan: true, agencyId: true } } },
  });
  if (!widget) return { error: NextResponse.json({ error: "Unknown widget." }, { status: 404 }) };
  // On an agency's custom domain, only that agency's own widgets (and its clients') are served.
  const host = await customHostFor(req.headers.get("host"));
  if (host && !hostServesWorkspace(host, { id: widget.workspaceId, agencyId: widget.workspace.agencyId })) {
    return { error: NextResponse.json({ error: "Unknown widget." }, { status: 404 }) };
  }
  const origin = req.headers.get("origin");
  if (!originAllowed(origin, widget.allowedOrigins)) return { error: originRejected() };
  const cors = corsHeaders(origin, widget.allowedOrigins);
  if (widget.workspace.agencyId) {
    const agency = await agencyContextFor(widget.workspaceId);
    if (!agency?.active) return { error: NextResponse.json({ error: "This widget is paused." }, { status: 403, headers: cors }) };
  }
  const limits = getPlanLimits(widget.workspace);
  if (limits.widgets !== Infinity) {
    const older = await db.widget.count({
      where: {
        workspaceId: widget.workspaceId,
        OR: [{ createdAt: { lt: widget.createdAt } }, { createdAt: widget.createdAt, id: { lt: widget.id } }],
      },
    });
    if (!widgetActive(limits, older)) {
      return { error: NextResponse.json({ error: "This widget is paused on the Free plan." }, { status: 403, headers: cors }) };
    }
  }
  return { widget, cors };
}

export const clientIp = (req: Request) => clientIpFrom(req.headers);

type Kind = "config" | "message" | "stream" | "typing";
// [capacity, refill per second] per IP, then per visitor.
const LIMITS: Record<Kind, { ip: [number, number]; visitor?: [number, number] }> = {
  config: { ip: [60, 1] },
  message: { ip: [30, 0.2], visitor: [10, 1 / 6] },
  stream: { ip: [30, 0.5], visitor: [10, 0.2] },
  typing: { ip: [60, 1], visitor: [20, 0.5] },
};

const limiter = namedLimiter;

/** Token-bucket limit per IP and per visitor. Returns a 429 response when exceeded. */
export function rateLimit(req: Request, kind: Kind, cors: Record<string, string>, visitorId?: string) {
  const conf = LIMITS[kind];
  let wait = limiter(`${kind}:ip`, conf.ip).take(clientIp(req));
  if (!wait && conf.visitor && visitorId) wait = limiter(`${kind}:visitor`, conf.visitor).take(visitorId);
  if (!wait) return null;
  return NextResponse.json(
    { error: "Too many requests. Please slow down." },
    { status: 429, headers: { ...cors, "Retry-After": String(wait), "Access-Control-Expose-Headers": "Retry-After" } },
  );
}
