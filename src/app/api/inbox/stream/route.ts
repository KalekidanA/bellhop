import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentWorkspace, getSession } from "@/lib/auth";
import { onHeartbeat, realtimeReady, sseFrame, subscribeWorkspace, type InboxEvent } from "@/lib/realtime/bus";

const PING = new TextEncoder().encode(": ping\n\n");

// Presence writes are coalesced per member: several tabs/devices cost one UPDATE per 20s, not one each.
const SEEN_EVERY_MS = 20_000;
const lastSeenWrite = (globalThis as unknown as { ostelSeen?: Map<string, number> }).ostelSeen ??= new Map();
function markSeen(membershipId: string) {
  const now = Date.now();
  if (now - (lastSeenWrite.get(membershipId) ?? 0) < SEEN_EVERY_MS) return;
  if (lastSeenWrite.size > 10_000) lastSeenWrite.clear();
  lastSeenWrite.set(membershipId, now);
  void db.membership.update({ where: { id: membershipId }, data: { lastSeenAt: new Date(now) } }).catch(() => lastSeenWrite.delete(membershipId));
}

// Workspace-wide SSE for the dashboard: list summaries + every conversation event. The heartbeat
// also marks the member as online (used for offline alerts). On `ready` the client re-syncs.
export async function GET(req: Request) {
  if (!(await getSession())) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const { workspace, membership } = await getCurrentWorkspace();
  try {
    await realtimeReady();
  } catch {
    return NextResponse.json({ error: "Live updates are unavailable." }, { status: 503, headers: { "Retry-After": "3" } });
  }
  markSeen(membership.id);

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string | Uint8Array) => {
        try {
          controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
        } catch {
          cleanup();
        }
      };
      const send = (e: InboxEvent | { type: "ready" }) => write(sseFrame(e));
      const close = () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      };
      const unsubscribe = subscribeWorkspace(workspace.id, send, close);
      const stopPing = onHeartbeat(() => {
        write(PING);
        markSeen(membership.id);
      });
      cleanup = () => {
        stopPing();
        unsubscribe();
      };
      req.signal.addEventListener("abort", close);
      write("retry: 3000\n\n");
      send({ type: "ready" });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
