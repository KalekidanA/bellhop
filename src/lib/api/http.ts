import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { db } from "@/lib/db";
import { clientIpFrom, namedLimiter } from "@/lib/rate-limit";
import { agencyContextFor } from "@/lib/agency/context";
import { redactError } from "@/lib/ai/keys";
import { API_BAD_AUTH_RATE, API_RATE, authenticateApiKey, type ApiKeyRecord, type ApiNeed } from "./keys";

export type ApiContext = { key: ApiKeyRecord; workspace: { id: string; plan: "FREE" | "PRO" | "BUSINESS" | "AGENCY"; name: string } };

const NO_STORE = { "Cache-Control": "no-store" };

export function apiError(status: number, code: string, message: string, headers: Record<string, string> = {}) {
  return NextResponse.json({ error: { code, message } }, { status, headers: { ...NO_STORE, ...headers } });
}

export const apiJson = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: NO_STORE });

/** Thrown inside handlers for a clean 4xx. */
export class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

// Coalesce lastUsedAt writes to at most one per key per minute.
const touched = new Map<string, number>();
function touch(id: string) {
  const now = Date.now();
  if ((touched.get(id) ?? 0) > now - 60_000) return;
  touched.set(id, now);
  void db.apiKey.update({ where: { id }, data: { lastUsedAt: new Date(now) } }).catch(() => {});
}

/**
 * Wraps a v1 handler: bearer-key auth with scope, per-key rate limit, paused-client check, JSON errors.
 * Keys are never logged; errors are redacted.
 */
export async function withApi(req: Request, need: ApiNeed, handler: (ctx: ApiContext) => Promise<Response>) {
  const auth = await authenticateApiKey({
    authorization: req.headers.get("authorization"),
    ip: clientIpFrom(req.headers),
    need,
    keyLimiter: namedLimiter("api-key", API_RATE),
    badAuthLimiter: namedLimiter("api-bad-auth", API_BAD_AUTH_RATE),
    findByHash: (hash) => db.apiKey.findUnique({ where: { hash }, select: { id: true, workspaceId: true, scope: true, revokedAt: true, createdById: true } }),
  });
  if (!auth.ok) return apiError(auth.status, auth.code, auth.message, auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {});
  touch(auth.key.id);
  const workspace = await db.workspace.findUnique({ where: { id: auth.key.workspaceId }, select: { id: true, plan: true, name: true, agencyId: true } });
  if (!workspace) return apiError(401, "unauthorized", "Unknown API key.");
  if (workspace.agencyId && !(await agencyContextFor(workspace.id))?.active) return apiError(403, "paused", "This workspace is paused.");
  try {
    return await handler({ key: auth.key, workspace });
  } catch (err) {
    if (err instanceof ApiProblem) return apiError(err.status, err.code, err.message);
    if (err instanceof ZodError) return apiError(400, "invalid_request", err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    console.error("[api]", new URL(req.url).pathname, redactError(err));
    return apiError(500, "server_error", "Something went wrong on our side.");
  }
}

export async function readJson(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > 64 * 1024) throw new ApiProblem(413, "too_large", "Request body is limited to 64 KB.");
  const text = await req.text();
  if (text.length > 64 * 1024) throw new ApiProblem(413, "too_large", "Request body is limited to 64 KB.");
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new ApiProblem(400, "invalid_json", "Body must be JSON.");
  }
}
