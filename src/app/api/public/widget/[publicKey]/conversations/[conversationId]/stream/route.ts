import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { loadPublicWidget, preflight, rateLimit, VISITOR_ID } from "@/lib/public-widget";
import { listPublicMessages } from "@/lib/answer/service";
import { realtimeReady, subscribe, type ConversationEvent } from "@/lib/realtime/bus";

const HEARTBEAT_MS = 25_000;

export async function OPTIONS(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  return preflight(req, (await ctx.params).publicKey);
}

// SSE for one conversation: replays messages after `after` / Last-Event-ID, then streams live events.
export async function GET(req: Request, ctx: { params: Promise<{ publicKey: string; conversationId: string }> }) {
  const { publicKey, conversationId } = await ctx.params;
  const found = await loadPublicWidget(publicKey, req);
  if (found.error) return found.error;
  const url = new URL(req.url);
  const visitorId = url.searchParams.get("visitorId") ?? "";
  if (!VISITOR_ID.test(visitorId)) return NextResponse.json({ error: "Invalid visitor." }, { status: 400, headers: found.cors });
  const limited = rateLimit(req, "stream", found.cors, visitorId);
  if (limited) return limited;
  const convo = await db.conversation.findFirst({
    where: { id: conversationId, workspaceId: found.widget.workspaceId, visitorId },
    select: { id: true, status: true },
  });
  if (!convo) return NextResponse.json({ error: "Conversation not found." }, { status: 404, headers: found.cors });
  const after = req.headers.get("last-event-id") ?? url.searchParams.get("after");
  try {
    await realtimeReady();
  } catch {
    return NextResponse.json({ error: "Live updates are unavailable. Retrying." }, { status: 503, headers: { ...found.cors, "Retry-After": "3" } });
  }

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ConversationEvent | { type: "ready"; status: string }, id?: string) => {
        try {
          controller.enqueue(encoder.encode(`${id ? `id: ${id}\n` : ""}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
        } catch {
          cleanup();
        }
      };
      // Subscribe before replaying so nothing slips between the query and the live feed.
      const sent = new Set<string>();
      let buffer: ConversationEvent[] | null = [];
      const forward = (e: ConversationEvent) => {
        if (e.type === "message") {
          if (sent.has(e.message.id)) return;
          sent.add(e.message.id);
          send(e, e.message.id);
        } else if (e.type !== "typing" || e.from === "agent") send(e);
      };
      const close = () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      };
      // If the LISTEN connection drops, close: the client reconnects and resumes from Last-Event-ID.
      const unsubscribe = subscribe(convo.id, (e) => (buffer ? buffer.push(e) : forward(e)), close);
      const ping = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          cleanup();
        }
      }, HEARTBEAT_MS);
      cleanup = () => {
        clearInterval(ping);
        unsubscribe();
      };
      req.signal.addEventListener("abort", close);

      controller.enqueue(encoder.encode("retry: 3000\n\n"));
      send({ type: "ready", status: convo.status });
      for (const message of await listPublicMessages(convo.id, after)) forward({ type: "message", message });
      const pending = buffer;
      buffer = null;
      pending.forEach(forward);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      ...found.cors,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
