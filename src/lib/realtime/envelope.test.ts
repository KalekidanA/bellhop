import { describe, expect, it, vi } from "vitest";
import { decodeEnvelope, encodeEnvelope, MAX_PAYLOAD_BYTES, routeEnvelope, splitDelta, type Envelope } from "./envelope";
import type { PublicMessage } from "./events";

const message = (content: string): PublicMessage => ({
  id: "msg_1",
  sender: "AI",
  content,
  citations: [],
  authorName: null,
  createdAt: "2026-12-04T00:00:00.000Z",
});
const bytes = (s: string) => Buffer.byteLength(s, "utf8");

describe("encodeEnvelope", () => {
  it("sends small events as-is", () => {
    const env: Envelope = { w: "ws1", c: "c1", e: { type: "status", status: "NEEDS_HUMAN" } };
    expect(encodeEnvelope(env)).toEqual([JSON.stringify(env)]);
  });

  it("turns an oversized message into a reference that keeps the draftId", () => {
    const env: Envelope = { w: "ws1", c: "c1", e: { type: "message", message: message("é".repeat(5000)), draftId: "d1" } };
    const [payload, ...rest] = encodeEnvelope(env);
    expect(rest).toEqual([]);
    expect(JSON.parse(payload!)).toEqual({ w: "ws1", c: "c1", ref: { messageId: "msg_1", draftId: "d1" } });
  });

  it("splits an oversized delta into in-order parts that each fit", () => {
    const text = "日本語".repeat(2000) + "🙂".repeat(500);
    const parts = encodeEnvelope({ w: "ws1", c: "c1", e: { type: "delta", draftId: "d1", text } });
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(bytes(p)).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
    expect(parts.map((p) => JSON.parse(p).e.text).join("")).toBe(text);
  });

  it("never splits a surrogate pair", () => {
    const parts = splitDelta("w", "c", { type: "delta", draftId: "d", text: "🙂".repeat(3000) });
    for (const p of parts) expect(JSON.parse(p).e.text).toMatch(/^(🙂)+$/u);
  });
});

describe("decodeEnvelope", () => {
  it("round-trips every envelope kind", () => {
    const envs: Envelope[] = [
      { w: "w", c: "c", e: { type: "message", message: message("hi") } },
      { w: "w", c: "c", e: { type: "typing", from: "visitor" } },
      { w: "w", c: "c", ref: { messageId: "m" } },
      {
        w: "w",
        s: {
          id: "c", status: "AI_HANDLING", visitorId: "v12345678", visitorName: null, visitorEmail: null, preview: "", lastSender: null,
          lastMessageAt: "2026-12-04T00:00:00.000Z", unread: false, assignedToId: null, assignedToName: null, escalationReason: null,
        },
      },
    ];
    for (const env of envs) expect(decodeEnvelope(encodeEnvelope(env)[0])).toEqual(env);
  });

  it("ignores malformed or foreign payloads", () => {
    for (const p of [undefined, "", "not json", "null", "[]", '"x"', "{}", '{"w":"w"}', '{"w":"w","c":"c"}',
      '{"w":"w","c":"c","e":{"type":"nope"}}', '{"w":"w","c":"c","e":{"type":"message"}}', '{"w":"w","c":"c","ref":{}}',
      '{"w":1,"c":"c","e":{"type":"draft","draftId":"d"}}', '{"w":"w","s":{}}']) {
      expect(decodeEnvelope(p)).toBeNull();
    }
  });
});

describe("routeEnvelope", () => {
  it("routes a conversation event to the conversation and its workspace", async () => {
    const e = { type: "draft", draftId: "d" } as const;
    expect(await routeEnvelope({ w: "w", c: "c", e }, vi.fn())).toEqual({
      workspaceId: "w",
      conversationId: "c",
      conversationEvent: e,
      inboxEvent: { type: "conversation", conversationId: "c", event: e },
    });
  });

  it("hydrates a reference from the database", async () => {
    const load = vi.fn().mockResolvedValue(message("long answer"));
    const routed = await routeEnvelope({ w: "w", c: "c", ref: { messageId: "msg_1", draftId: "d" } }, load);
    expect(load).toHaveBeenCalledWith("msg_1");
    expect(routed?.conversationEvent).toEqual({ type: "message", message: message("long answer"), draftId: "d" });
  });

  it("drops a reference whose message is gone", async () => {
    expect(await routeEnvelope({ w: "w", c: "c", ref: { messageId: "x" } }, async () => null)).toBeNull();
  });

  it("sends summaries to the workspace only", async () => {
    const env = decodeEnvelope(JSON.stringify({ w: "w", s: { id: "c" } }))!;
    const routed = await routeEnvelope(env, vi.fn());
    expect(routed?.conversationId).toBeUndefined();
    expect(routed?.inboxEvent.type).toBe("summary");
  });
});
