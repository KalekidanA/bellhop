import { NextResponse } from "next/server";
import { customHostFor } from "@/lib/agency/custom-host";
import { appManifest } from "@/lib/push/manifest";

/** The installable phone inbox. On an agency's custom domain it carries their brand, never ours. */
export async function GET(req: Request) {
  const host = await customHostFor(req.headers.get("x-forwarded-host") ?? req.headers.get("host")).catch(() => null);
  return NextResponse.json(appManifest(host?.brand ?? null), {
    headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=3600" },
  });
}
