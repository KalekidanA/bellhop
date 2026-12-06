/** Pure helpers for the email channel. */

export const parseAddress = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();
export const parseName = (s: string) => s.match(/^\s*"?([^"<]+?)"?\s*</)?.[1]?.trim() || null;

/** The workspace token from the first recipient on our inbound domain. */
export function inboundToken(to: string[], domain: string) {
  const d = domain.toLowerCase();
  for (const raw of to) {
    const addr = parseAddress(raw);
    const at = addr.lastIndexOf("@");
    if (at > 0 && addr.slice(at + 1) === d) {
      const local = addr.slice(0, at).split("+")[0]!;
      if (/^[a-z0-9]{6,40}$/.test(local)) return local;
    }
  }
  return null;
}

/** Auto-replies, bounces and bulk mail never reach the AI (prevents reply loops). */
export function isAutomated(from: string, headers: Record<string, string> | null | undefined, inboundDomain: string) {
  const addr = parseAddress(from);
  if (!addr.includes("@")) return true;
  if (addr.endsWith(`@${inboundDomain.toLowerCase()}`)) return true;
  if (/^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?)([+.@-]|$)/.test(addr)) return true;
  const h = Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).toLowerCase()]));
  if (h["auto-submitted"] && h["auto-submitted"] !== "no") return true;
  if (["bulk", "list", "junk", "auto_reply"].includes(h["precedence"] ?? "")) return true;
  if (h["list-id"] || h["list-unsubscribe"] || h["x-autoreply"] || h["x-autorespond"]) return true;
  return false;
}

/** Drops quoted history from a reply ("On … wrote:", "> …", Outlook separators). */
export function stripQuoted(text: string) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^On .{0,200}wrote:\s*$/.test(line) || /^-{2,}\s*Original Message\s*-{2,}/i.test(line) || /^From: .+/.test(line) && out.length) break;
    if (line.startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").trim().slice(0, 8_000);
}

export const replySubject = (subject: string | null | undefined) => {
  const s = (subject ?? "").trim() || "Your message";
  return /^re:/i.test(s) ? s : `Re: ${s}`;
};
