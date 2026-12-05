import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { redactError } from "@/lib/ai/keys";
import { verifySvix } from "@/lib/agency/svix";
import { handleInboundEmail, type InboundEvent } from "@/lib/email-channel";

export const dynamic = "force-dynamic";

// Resend inbound (`email.received`) → the client's shared inbox. Svix-signed; verified on the raw body.
export async function POST(req: Request) {
  const secret = env().RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Inbound email isn't configured." }, { status: 503 });
  if (Number(req.headers.get("content-length") ?? 0) > 1_000_000) return NextResponse.json({ error: "Too large." }, { status: 413 });
  const raw = await req.text();
  const ok = verifySvix(secret, raw, { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") });
  if (!ok) return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  let event: InboundEvent;
  try {
    event = JSON.parse(raw) as InboundEvent;
  } catch {
    return NextResponse.json({ error: "Malformed." }, { status: 400 });
  }
  try {
    return NextResponse.json({ result: await handleInboundEmail(event) });
  } catch (e) {
    console.error("[inbound]", redactError(e));
    return NextResponse.json({ error: "Processing failed." }, { status: 500 });
  }
}
