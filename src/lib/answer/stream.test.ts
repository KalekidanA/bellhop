import { describe, expect, it } from "vitest";
import type { ChatEvent } from "@/lib/ai/provider";
import { consumeAnswer } from "./stream";

async function* fake(parts: string[], refused = false): AsyncGenerator<ChatEvent> {
  for (const text of parts) yield { type: "text", text };
  yield { type: "done", model: "fake-1", promptTokens: 10, completionTokens: 5, refused };
}
const chunks = [{ url: "https://acme.example/shipping", heading: "Shipping", content: "US only." }];

async function answer(parts: string[], refused = false) {
  const deltas: string[] = [];
  const r = await consumeAnswer(fake(parts, refused), chunks, (d) => deltas.push(d));
  return { ...r, streamed: deltas.join("") };
}

describe("consumeAnswer with a fake provider", () => {
  it("streams clean text, cites, and keeps the AI on a confident answer", async () => {
    const r = await answer(["We ship in the US", " only [1].\n<confi", "dence>0.92</confidence>"]);
    expect(r.streamed).not.toContain("confidence");
    expect(r).toMatchObject({ text: "We ship in the US only [1].", confidence: 0.92, escalation: null, model: "fake-1" });
    expect(r.citations).toEqual([{ n: 1, url: "https://acme.example/shipping", title: "Shipping" }]);
  });

  it("escalates on low confidence and on I don't know", async () => {
    expect((await answer(["Maybe [1]. <confidence>0.3</confidence>"])).escalation).toBe("low_confidence");
    expect((await answer(["I don't know that. Want a human? <confidence>0.8</confidence>"])).escalation).toBe("low_confidence");
  });

  it("escalates refusals and empty answers", async () => {
    expect((await answer([], true)).escalation).toBe("refused");
    expect((await answer(["<confidence>0.9</confidence>"])).escalation).toBe("ai_error");
  });
});
