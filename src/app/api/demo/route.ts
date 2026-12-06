import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIpFrom, namedLimiter } from "@/lib/rate-limit";
import { startDemo } from "@/lib/demo/session";

// Landing "Try it on your website": reads up to 5 pages of the visitor's site (no DB rows for the pages).
export async function POST(req: Request) {
  const ip = clientIpFrom(req.headers);
  if (namedLimiter("demo-start", [5, 5 / 3600]).take(ip)) return NextResponse.json({ ok: false, code: "limit", message: "Too many tries. Please wait a bit." }, { status: 429 });
  const body = z.object({ url: z.string().max(500) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ ok: false, code: "invalid", message: "Enter your website address." }, { status: 400 });
  const r = await startDemo({ ip, url: body.data.url });
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "limit" ? 429 : 400, headers: { "Cache-Control": "no-store" } });
}
