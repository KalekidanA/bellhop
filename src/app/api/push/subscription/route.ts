import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { pushConfigured, removeSubscription, saveSubscription } from "@/lib/push/push";

// This device's Web Push subscription for the signed-in user (Settings toggle + the service worker's
// pushsubscriptionchange). Same-origin only (CSRF check in the proxy).

const body = z.object({ subscription: z.unknown(), old: z.string().max(1000).optional() });

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!pushConfigured()) return NextResponse.json({ error: "Push notifications aren't set up on this server." }, { status: 503 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  if (parsed.data.old) await removeSubscription(session.userId, parsed.data.old);
  const ok = await saveSubscription(session.userId, parsed.data.subscription, req.headers.get("user-agent"));
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This browser's push subscription isn't usable." }, { status: 400 });
}

export async function DELETE(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const endpoint = z.object({ endpoint: z.string().max(1000) }).safeParse(await req.json().catch(() => null));
  if (!endpoint.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  await removeSubscription(session.userId, endpoint.data.endpoint);
  return NextResponse.json({ ok: true });
}
