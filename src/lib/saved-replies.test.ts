import { describe, expect, it } from "vitest";
import { fillSavedReply, matchSavedReplies, slashQuery } from "./saved-replies";

describe("saved reply variables", () => {
  it("fills visitor and agent first names", () => {
    expect(fillSavedReply("Hi {visitor_name}, it's {agent_name} here.", { visitorName: "Ana María López", agentName: "Kal Smith" })).toBe("Hi Ana, it's Kal here.");
  });

  it("falls back when names are unknown", () => {
    expect(fillSavedReply("Hi {visitor_name}! — {agent_name}", { visitorName: null, agentName: "  " })).toBe("Hi there! — the team");
  });

  it("tolerates case and spaces, repeats, and leaves unknown placeholders alone", () => {
    expect(fillSavedReply("{ Visitor_Name } {VISITOR_NAME} {order_id} {}", { visitorName: "Bo" })).toBe("Bo Bo {order_id} {}");
  });

  it("does not re-expand values that look like variables", () => {
    expect(fillSavedReply("Hi {visitor_name}", { visitorName: "{agent_name}" })).toBe("Hi {agent_name}");
  });
});

describe("slash picker", () => {
  it("only triggers on a leading /word", () => {
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/Ref")).toBe("ref");
    expect(slashQuery("/refund policy")).toBeNull();
    expect(slashQuery("hello /refund")).toBeNull();
    expect(slashQuery("")).toBeNull();
  });

  it("ranks title prefix, then title contains, then text", () => {
    const replies = [
      { title: "Shipping times", content: "We ship in 2 days, refunds aside." },
      { title: "Refund policy", content: "30 days." },
      { title: "Late refund", content: "Sorry!" },
      { title: "Hours", content: "9–5" },
    ];
    expect(matchSavedReplies(replies, "ref").map((r) => r.title)).toEqual(["Refund policy", "Late refund", "Shipping times"]);
    expect(matchSavedReplies(replies, "").map((r) => r.title)).toEqual(["Hours", "Late refund", "Refund policy", "Shipping times"]);
    expect(matchSavedReplies(replies, "zzz")).toEqual([]);
  });
});
