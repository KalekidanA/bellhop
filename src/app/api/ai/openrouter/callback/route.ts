import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { storeCredential } from "@/lib/ai/credentials";
import { redactError } from "@/lib/ai/keys";
import { exchangeOpenRouterCode } from "@/lib/ai/openrouter";

const back = (status: string) => NextResponse.redirect(`${appUrl()}/ai-key?openrouter=${status}`, 303);

export async function GET(req: NextRequest) {
  const state = req.nextUrl.searchParams.get("state");
  const code = req.nextUrl.searchParams.get("code");
  if (!state) return back("invalid");

  // Single use: delete first so a replayed callback finds nothing.
  const pending = await db.oAuthState.findUnique({ where: { state } });
  if (!pending) return back("expired");
  await db.oAuthState.delete({ where: { id: pending.id } });
  if (pending.expiresAt < new Date()) return back("expired");
  if (!code) return back("cancelled");

  const session = await getSession();
  if (!session) return NextResponse.redirect(`${appUrl()}/login?next=/ai-key`, 303);
  const member = await db.membership.findUnique({
    where: { userId_workspaceId: { userId: session.userId, workspaceId: pending.workspaceId } },
  });
  if (!member || member.role === "AGENT") return back("forbidden");

  try {
    const apiKey = await exchangeOpenRouterCode(code, pending.codeVerifier);
    await storeCredential({
      workspaceId: pending.workspaceId,
      provider: "OPENROUTER",
      source: "OAUTH_PKCE",
      apiKey,
      creditLimit: pending.creditLimit === null ? null : Number(pending.creditLimit),
    });
  } catch (err) {
    console.error("OpenRouter connect failed:", redactError(err));
    return back("failed");
  }
  return back("connected");
}
