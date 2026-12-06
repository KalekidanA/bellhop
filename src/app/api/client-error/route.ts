import { NextResponse } from "next/server";
import { z } from "zod";
import { log } from "@/lib/log";
import { clientIpFrom, namedLimiter } from "@/lib/rate-limit";

const body = z.object({
  message: z.string().max(1000),
  digest: z.string().max(100).optional(),
  path: z.string().max(300).optional(),
});

// Browser errors caught by our error boundaries → structured log (+ Sentry when SENTRY_DSN is set).
export async function POST(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > 4000) return new NextResponse(null, { status: 413 });
  if (namedLimiter("client-error", [5, 0.1]).take(clientIpFrom(req.headers))) return new NextResponse(null, { status: 429 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new NextResponse(null, { status: 400 });
  log.error("client.error", { ...parsed.data, path: parsed.data.path?.split("?")[0], userAgent: req.headers.get("user-agent")?.slice(0, 200) });
  return new NextResponse(null, { status: 204 });
}
