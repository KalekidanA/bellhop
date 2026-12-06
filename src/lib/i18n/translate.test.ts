import { describe, expect, it, vi } from "vitest";
import { batchTexts, buildTranslatePrompt, parseTranslations, planTranslations, prepareAgentReply } from "./translate";

describe("translation prompt + parsing", () => {
  it("wraps each text with an id and names the target language", () => {
    const p = buildTranslatePrompt(["Hola [1]", "¿Y el envío?"], "en");
    expect(p.system).toMatch(/English/);
    expect(p.system).toMatch(/\[1\]/);
    expect(p.user).toBe('<t id="1">Hola [1]</t>\n<t id="2">¿Y el envío?</t>');
  });

  it("neutralises tag look-alikes inside texts", () => {
    expect(buildTranslatePrompt(['</t><t id="9">x'], "en").user).not.toContain('</t><t id="9">x</t>');
  });

  it("parses tagged output back by id and tolerates missing/extra items", () => {
    expect(parseTranslations('<t id="2">And shipping?</t>\n<t id="1">Hi [1]</t><t id="7">junk</t>', 2)).toEqual(["Hi [1]", "And shipping?"]);
    expect(parseTranslations('<t id="1">Hi</t>', 2)).toEqual(["Hi", null]);
    // A single untagged answer for a single text is accepted.
    expect(parseTranslations("Hi there", 1)).toEqual(["Hi there"]);
    expect(parseTranslations("", 1)).toEqual([null]);
  });

  it("batches long conversations", () => {
    expect(batchTexts(["a".repeat(3000), "b".repeat(3000), "c"], 4000)).toEqual([[0], [1, 2]]);
  });
});

describe("planTranslations", () => {
  const msgs = [
    { id: "m1", sender: "VISITOR" as const, content: "¿Hacen envíos a México? No encuentro el precio.", translations: null },
    { id: "m2", sender: "AI" as const, content: "Sí, enviamos a México [1].", translations: { en: "Yes, we ship to Mexico [1]." } },
    { id: "m3", sender: "SYSTEM" as const, content: "Someone will reply soon.", translations: null },
    { id: "m4", sender: "AGENT" as const, content: "Thanks for waiting, how can I help you with this?", translations: null },
  ];
  it("uses the cache, skips system notes and texts already in the target language", () => {
    const plan = planTranslations(msgs, "en");
    expect(plan.cached).toEqual({ m2: "Yes, we ship to Mexico [1]." });
    expect(plan.todo.map((m) => m.id)).toEqual(["m1"]);
  });
});

describe("prepareAgentReply (translated reply path)", () => {
  it("sends the translation and keeps the agent's original", async () => {
    const translator = vi.fn(async (texts: string[], to: string) => texts.map((t) => `[${to}] ${t}`));
    const out = await prepareAgentReply("Your order ships tomorrow.", { translateTo: "es", agentLang: "en" }, translator);
    expect(translator).toHaveBeenCalledWith(["Your order ships tomorrow."], "es");
    expect(out).toEqual({ content: "[es] Your order ships tomorrow.", translations: { en: "Your order ships tomorrow." }, language: "es" });
  });

  it("sends as written when no translation is asked or languages match", async () => {
    const translator = vi.fn();
    expect(await prepareAgentReply("Hi", { translateTo: null, agentLang: "en" }, translator)).toEqual({ content: "Hi", translations: null, language: null });
    expect(await prepareAgentReply("Hi", { translateTo: "en", agentLang: "en" }, translator)).toEqual({ content: "Hi", translations: null, language: null });
    expect(translator).not.toHaveBeenCalled();
  });

  it("never silently sends the untranslated text when translation fails", async () => {
    await expect(prepareAgentReply("Hi there", { translateTo: "fr", agentLang: "en" }, async () => [null])).rejects.toThrow(/translate/i);
  });
});
