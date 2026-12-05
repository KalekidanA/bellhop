import { describe, expect, it } from "vitest";
import { detectLanguage, resolveVisitorLanguage } from "./detect";
import { normalizeLang } from "./languages";

describe("detectLanguage", () => {
  it.each([
    ["Hi, do you ship to Canada and how long does it take?", "en"],
    ["Hola, ¿hacen envíos a México? ¿Cuánto tarda el pedido?", "es"],
    ["Bonjour, est-ce que vous livrez en Belgique ? Je voudrais savoir le prix.", "fr"],
    ["Hallo, liefern Sie auch nach Österreich? Ich möchte das wissen.", "de"],
    ["Olá, vocês entregam em Portugal? Não encontrei o preço.", "pt"],
    ["Ciao, spedite anche in Svizzera? Vorrei sapere il prezzo della consegna.", "it"],
    ["Hallo, leveren jullie ook in België? Ik wil graag weten hoe lang het duurt.", "nl"],
    ["Здравствуйте, вы доставляете в Казахстан?", "ru"],
    ["你好，你们可以送到上海吗？", "zh"],
    ["こんにちは、日本に発送できますか？", "ja"],
    ["안녕하세요, 한국으로 배송되나요?", "ko"],
    ["مرحبا، هل تشحنون إلى مصر؟", "ar"],
    ["नमस्ते, क्या आप भारत में डिलीवरी करते हैं?", "hi"],
  ])("%s → %s", (text, lang) => {
    expect(detectLanguage(text)).toBe(lang);
  });

  it("returns null when the text is too short or ambiguous to tell", () => {
    for (const t of ["ok", "thanks!", "👍", "1234", "", "Netflix iPhone"]) expect(detectLanguage(t)).toBeNull();
  });
});

describe("resolveVisitorLanguage (fallbacks)", () => {
  it("prefers what the message says", () => {
    expect(resolveVisitorLanguage({ text: "¿Dónde está mi pedido? No ha llegado todavía.", browser: "en-US", previous: "en" })).toBe("es");
  });
  it("keeps the conversation's language for short replies", () => {
    expect(resolveVisitorLanguage({ text: "ok", browser: "en-US", previous: "fr" })).toBe("fr");
  });
  it("falls back to the browser language, then null", () => {
    expect(resolveVisitorLanguage({ text: "ok", browser: "de-AT", previous: null })).toBe("de");
    expect(resolveVisitorLanguage({ text: "ok", browser: "xx-YY", previous: null })).toBeNull();
    expect(resolveVisitorLanguage({ text: "ok" })).toBeNull();
  });
  it("normalizes browser tags", () => {
    expect(normalizeLang("pt_BR")).toBe("pt");
    expect(normalizeLang("ZH-hant-TW")).toBe("zh");
    expect(normalizeLang("klingon")).toBeNull();
  });
});
