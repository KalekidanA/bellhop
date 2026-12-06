import { NextResponse } from "next/server";
import { checkHealth, type Health } from "@/lib/health";

export const dynamic = "force-dynamic";

// Cached for 5s so a flood of checks costs at most one set of queries.
let cached: { at: number; health: Health } | null = null;

export async function GET() {
  if (!cached || Date.now() - cached.at > 5000) cached = { at: Date.now(), health: await checkHealth() };
  const { health } = cached;
  return NextResponse.json(health, { status: health.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
