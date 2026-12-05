import { redactError } from "@/lib/ai/keys";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { parseStripeEvent, verifyStripeSignature } from "@/lib/billing/stripe-events";
import { handleStripeEvent } from "@/lib/billing/webhook";

export const dynamic = "force-dynamic";

// Stripe → us. Signature is checked against the raw body before anything is parsed.
export async function POST(req: Request) {
  const secret = env().STRIPE_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Stripe webhooks aren't configured." }, { status: 503 });
  const raw = await req.text();
  if (!verifyStripeSignature(secret, raw, req.headers.get("stripe-signature"))) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }
  const event = parseStripeEvent(raw);
  if (!event) return NextResponse.json({ error: "Malformed event." }, { status: 400 });
  try {
    const result = await handleStripeEvent(event);
    return NextResponse.json({ received: true, result });
  } catch (e) {
    console.error("stripe webhook failed", event.id, event.type, redactError(e));
    return NextResponse.json({ error: "Processing failed." }, { status: 500 });
  }
}
