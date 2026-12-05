import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getCurrentWorkspace, getSession } from "@/lib/auth";
import { realtimeReady, subscribeWorkspace, type InboxEvent } from "@/lib/realtime/bus";

const HEARTBEAT_MS = 25_000;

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
  const seen = () => db.membership.update({ where: { id: membership.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  await seen();

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      const send = (e: InboxEvent | { type: "ready" }) => write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      const close = () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      };
      const unsubscribe = subscribeWorkspace(workspace.id, send, close);
      const ping = setInterval(() => {
        write(": ping\n\n");
        void seen();
      }, HEARTBEAT_MS);
      cleanup = () => {
        clearInterval(ping);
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
