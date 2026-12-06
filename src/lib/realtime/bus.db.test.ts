import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Runs against the real database (skipped when none is configured).
const hasDb = !!process.env.DATABASE_URL;
vi.mock("server-only", () => ({}));

const { db } = await import("@/lib/db");
const { listenerAppName, onHeartbeat, publish, realtimeReady, realtimeStats, subscribe, subscribeWorkspace } = await import("./bus");

const listenerConnections = async () => {
  const rows = await db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = ${listenerAppName()} AND pid <> pg_backend_pid()`;
  return Number(rows[0]!.n);
};

describe.skipIf(!hasDb)("realtime bus: one LISTEN connection per process", () => {
  let ws = "";
  let convos: string[] = [];
  beforeAll(async () => {
    const before = await listenerConnections();
    expect(before).toBe(0);
    const w = await db.workspace.create({ data: { name: "Bus test", referralCode: `bus${Date.now()}` } });
    ws = w.id;
    convos = (
      await Promise.all(Array.from({ length: 20 }, (_, i) => db.conversation.create({ data: { workspaceId: ws, visitorId: `bus-visitor-${i}` } })))
    ).map((c) => c.id);
  });
  afterAll(async () => {
    await db.workspace.delete({ where: { id: ws } }).catch(() => {});
  });

  it("1,000 widget streams + 200 inbox streams share a single LISTEN connection and all get the event", { timeout: 20_000 }, async () => {
    const got = new Map<string, number>();
    const unsubs: (() => void)[] = [];
    for (let i = 0; i < 1000; i++) {
      const key = `w${i}`;
      unsubs.push(subscribe(convos[i % convos.length]!, (e) => e.type === "status" && got.set(key, (got.get(key) ?? 0) + 1)));
    }
    let inbox = 0;
    for (let i = 0; i < 200; i++) unsubs.push(subscribeWorkspace(ws, (e) => void (e.type === "conversation" && inbox++)));
    await realtimeReady();
    expect(await listenerConnections()).toBe(1);
    expect(realtimeStats()).toMatchObject({ listening: true, conversationListeners: 1000, workspaceListeners: 200 });

    await Promise.all(convos.map((c) => publish(c, { type: "status", status: "NEEDS_HUMAN" })));
    for (let i = 0; i < 100 && (got.size < 1000 || inbox < 200 * convos.length); i++) await new Promise((r) => setTimeout(r, 50));
    expect(got.size).toBe(1000);
    expect([...got.values()].every((n) => n === 1)).toBe(true);
    expect(inbox).toBe(200 * convos.length);
    expect(await listenerConnections()).toBe(1);

    unsubs.forEach((u) => u());
    expect(realtimeStats()).toMatchObject({ conversationListeners: 0, workspaceListeners: 0 });
  });

  it("one shared heartbeat timer for every stream", () => {
    const offs = Array.from({ length: 500 }, () => onHeartbeat(() => {}));
    expect(realtimeStats().heartbeatStreams).toBe(500);
    offs.forEach((off) => off());
    expect(realtimeStats().heartbeatStreams).toBe(0);
  });
});
