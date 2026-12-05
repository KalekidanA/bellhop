export const SAVED_REPLY_VARIABLES = ["visitor_name", "agent_name"] as const;
export const MAX_SAVED_REPLIES = 200;
export const MAX_SAVED_REPLY_CHARS = 4000;

export type SavedReplyVars = { visitorName?: string | null; agentName?: string | null };

const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

/**
 * Fills {visitor_name} and {agent_name} (case- and space-tolerant: `{ Visitor_Name }`). Visitor name
 * is the first name, "there" when unknown ("Hi there"); agent name falls back to "the team".
 * Unknown {placeholders} are left as written.
 */
export function fillSavedReply(text: string, vars: SavedReplyVars) {
  const values: Record<string, string> = {
    visitor_name: firstName(vars.visitorName) ?? "there",
    agent_name: firstName(vars.agentName) ?? "the team",
  };
  return text.replace(/\{\s*([a-z_]+)\s*\}/gi, (all, name: string) => values[name.toLowerCase()] ?? all);
}

/** The "/query" being typed at the start of the reply box, or null. */
export function slashQuery(value: string) {
  const m = /^\/([^\s/]*)$/.exec(value);
  return m ? m[1]!.toLowerCase() : null;
}

/** Saved replies matching a slash query: title prefix first, then title/text contains; max 8. */
export function matchSavedReplies<T extends { title: string; content: string }>(replies: T[], query: string) {
  const q = query.toLowerCase();
  const scored = replies
    .map((r) => {
      const title = r.title.toLowerCase();
      const score = !q ? 1 : title.startsWith(q) ? 0 : title.includes(q) ? 1 : r.content.toLowerCase().includes(q) ? 2 : -1;
      return { r, score };
    })
    .filter((x) => x.score >= 0);
  return scored.sort((a, b) => a.score - b.score || a.r.title.localeCompare(b.r.title)).slice(0, 8).map((x) => x.r);
}
