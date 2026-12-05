"use server";

import { getCurrentWorkspace } from "@/lib/auth";
import { agentReply, handBackToAi, resolveConversation } from "@/lib/conversations";

function devOnly() {
  if (process.env.NODE_ENV === "production") throw new Error("Not available.");
}

export async function devAgentAction(conversationId: string, action: "reply" | "handback" | "resolve", content = "") {
  devOnly();
  const { workspace, user } = await getCurrentWorkspace();
  if (typeof conversationId !== "string" || conversationId.length > 40) throw new Error("Bad id.");
  content = String(content).slice(0, 4000);
  if (action === "reply" && content.trim()) await agentReply(workspace.id, user.id, conversationId, content.trim());
  if (action === "handback") await handBackToAi(workspace.id, conversationId);
  if (action === "resolve") await resolveConversation(workspace.id, conversationId);
}
