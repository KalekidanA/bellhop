import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChatEvent, ChatRequest } from "@/lib/ai/provider";

// Runs against the real database (skipped when none is configured). The AI provider is mocked.
const hasDb = !!process.env.DATABASE_URL && !!process.env.ENCRYPTION_KEY;
process.env.PLATFORM_OPENROUTER_KEY = "sk-or-platform-test";
process.env.SESSION_SECRET ??= "test-session-secret-0123456789";

vi.mock("server-only", () => ({}));
const calls: { cred: { apiKey: string }; req: ChatRequest }[] = [];
vi.mock("@/lib/ai/provider", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/provider")>()),
  // Fake model: "translates" by prefixing the target language, keeps the tags.
  chat: async function* (cred: { apiKey: string }, req: ChatRequest): AsyncGenerator<ChatEvent> {
    calls.push({ cred, req });
    const to = /into (\w+)\./.exec(req.system)?.[1] ?? "?";
    yield { type: "text", text: req.messages[0]!.content.replace(/(<t id="\d+">)/g, `$1(${to}) `) };
    yield { type: "done", model: "fake", promptTokens: 10, completionTokens: 10, costUsd: 0.000_5 };
  },
}));

const { db } = await import("@/lib/db");
const { storeCredential } = await import("@/lib/ai/credentials");
const { translateAgentReply, translateConversation, TranslateError } = await import("./translate-service");
const { agentReply } = await import("@/lib/conversations");

const tag = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

describe.skipIf(!hasDb)("translation (database, mocked AI)", () => {
  const made: string[] = [];
  let user = "";
  beforeAll(async () => {
    user = (await db.user.create({ data: { email: `tr${tag()}@test.dev`, name: "Sam" } })).id;
  });
  afterAll(async () => {
    await db.usageLedger.deleteMany({ where: { agencyId: { in: made } } });
    await db.workspace.deleteMany({ where: { id: { in: made } } });
    await db.user.delete({ where: { id: user } });
    for (const id of made) await db.job.deleteMany({ where: { kind: "embed_workspace", payload: { path: ["workspaceId"], equals: id } } });
  });

  async function setup(plan: "FREE" | "BUSINESS", ownKey: boolean) {
    const ws = await db.workspace.create({ data: { name: `tr ${plan}`, plan, referralCode: `tr${tag()}`, memberships: { create: { userId: user, role: "OWNER" } } } });
    made.push(ws.id);
    if (ownKey) await storeCredential({ workspaceId: ws.id, provider: "OPENAI", source: "MANUAL", apiKey: "sk-own-test-key-1234" });
    const c = await db.conversation.create({ data: { workspaceId: ws.id, visitorId: `v${tag()}`, visitorLanguage: "es", status: "NEEDS_HUMAN" } });
    await db.message.createMany({
      data: [
        { conversationId: c.id, sender: "VISITOR", content: "¿Hacen envíos a México? No encuentro el precio." },
        { conversationId: c.id, sender: "SYSTEM", content: "Te pongo en contacto con el equipo." },
      ],
    });
    return { ws: ws.id, convo: c.id };
  }

  it("own key: translates visitor messages for the agent and caches them (second look is free)", async () => {
    const { ws, convo } = await setup("FREE", true);
    calls.length = 0;
    const first = await translateConversation(ws, convo, "en");
    expect(Object.values(first)).toEqual(["(English) ¿Hacen envíos a México? No encuentro el precio."]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.cred.apiKey).toBe("sk-own-test-key-1234");
    expect(await translateConversation(ws, convo, "en")).toEqual(first);
    expect(calls).toHaveLength(1);
  });

  it("translated reply path: the visitor gets the translation, the agent's original is kept", async () => {
    const { ws, convo } = await setup("FREE", true);
    await translateConversation(ws, convo, "en");
    const prepared = await translateAgentReply(ws, convo, "It ships tomorrow.", { translateTo: "es", agentLang: "en" });
    const sent = await agentReply(ws, user, convo, prepared.content, { language: prepared.language!, translations: prepared.translations! });
    expect(sent.content).toBe("(Spanish) It ships tomorrow.");
    const row = await db.message.findUniqueOrThrow({ where: { id: sent.id } });
    expect(row).toMatchObject({ language: "es", translations: { en: "It ships tomorrow." } });
    // Shown back to the agent in English from the cache, no AI call.
    calls.length = 0;
    const view = await translateConversation(ws, convo, "en");
    expect(view[sent.id]).toBe("It ships tomorrow.");
    expect(calls).toHaveLength(0);
  });

  it("no AI source: a clear error, nothing sent", async () => {
    const { ws, convo } = await setup("FREE", false);
    await expect(translateAgentReply(ws, convo, "Hello there", { translateTo: "es", agentLang: "en" })).rejects.toThrow(TranslateError);
  });

  it("included Ostel AI: uses the platform key and counts toward AI credits on the conversation", async () => {
    const { ws, convo } = await setup("BUSINESS", false);
    calls.length = 0;
    await translateConversation(ws, convo, "en");
    expect(calls[0]!.cred.apiKey).toBe("sk-or-platform-test");
    const c = await db.conversation.findUniqueOrThrow({ where: { id: convo } });
    expect(c.platformAiCredits).toBe(1);
    const ledger = await db.usageLedger.findMany({ where: { agencyId: ws, kind: "AI_CALL" } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.costMicros).toBe(500);
  });

  it("included AI used up and no own key: translation pauses with a plain message", async () => {
    const { ws, convo } = await setup("BUSINESS", false);
    const { agencyContextFor } = await import("@/lib/agency/context");
    const ctx = (await agencyContextFor(ws))!;
    await db.usageQuota.upsert({
      where: { agencyId_period: { agencyId: ws, period: ctx.period } },
      create: { agencyId: ws, period: ctx.period, aiCredits: ctx.base.ai },
      update: { aiCredits: ctx.base.ai },
    });
    await expect(translateConversation(ws, convo, "en")).rejects.toThrow(/AI credits are used up/);
    await db.usageQuota.deleteMany({ where: { agencyId: ws } });
  });
});
