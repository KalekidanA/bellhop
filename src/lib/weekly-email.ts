import { escape } from "@/lib/email";

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** The last full Monday–Monday week (UTC) before `now`. `key` is its Monday. */
export function lastFullWeek(now: Date) {
  const day = (now.getUTCDay() + 6) % 7; // Monday = 0
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - day));
  const from = new Date(to.getTime() - 7 * 864e5);
  return { key: ymd(from), from, to };
}

export function weekFromKey(key: string) {
  const from = new Date(`${key}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || from.getUTCDay() !== 1) return null;
  return { key, from, to: new Date(from.getTime() + 7 * 864e5) };
}

const fmt = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export type WeeklyInput = {
  workspaceName: string;
  week: { from: Date; to: Date };
  stats: { conversations: number; aiAnswered: number; toTeam: number };
  top: { text: string; n: number }[];
  unanswered: { text: string; count: number } | null;
  appUrl: string;
  /** White-label brand (no Ostel name anywhere); null = Ostel. */
  brand: { name: string; color: string } | null;
};

/** The weekly summary: plain words, one column, readable on a phone. */
export function weeklyEmail(o: WeeklyInput) {
  const sender = o.brand?.name ?? "Ostel";
  const color = o.brand?.color ?? "#D9572B";
  const range = `${fmt(o.week.from)} – ${fmt(new Date(o.week.to.getTime() - 864e5))}`;
  const subject = `Your week: ${plural(o.stats.aiAnswered, "chat")} answered by AI`;
  const heading = `Your week at ${o.workspaceName}`;
  const summary = `${plural(o.stats.conversations, "chat")} this week (${range}). The AI answered ${o.stats.aiAnswered.toLocaleString("en-US")} on its own and sent ${o.stats.toTeam.toLocaleString("en-US")} to your team.`;
  const top = o.top.slice(0, 5);
  const gapUrl = `${o.appUrl}/unanswered`;
  const settingsUrl = `${o.appUrl}/settings#weekly`;
  const gap = o.unanswered
    ? `One question the AI couldn't answer${o.unanswered.count > 1 ? ` (asked ${o.unanswered.count} times)` : ""}: “${o.unanswered.text}” Add the answer once and it will know next time.`
    : null;
  const footer = `You get this every Monday. To stop it, turn off “Weekly summary” in Settings: ${settingsUrl}`;

  const text = [
    heading,
    "",
    summary,
    ...(top.length ? ["", "What people asked most:", ...top.map((q, i) => `${i + 1}. ${q.text}${q.n > 1 ? ` (${q.n})` : ""}`)] : []),
    ...(gap ? ["", gap, `Add the answer: ${gapUrl}`] : []),
    "",
    `Open your inbox: ${o.appUrl}/inbox`,
    "",
    footer,
    `— ${sender}`,
  ].join("\n");

  const p = (t: string, extra = "") => `<p style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;margin:0 0 16px${extra}">${t}</p>`;
  const button = (label: string, url: string) =>
    `<a href="${escape(url)}" style="display:inline-block;background:${escape(color)};color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-family:Arial,sans-serif;font-size:16px">${escape(label)}</a>`;
  const html = `<div style="background:#FAF7F2;padding:24px 16px;color:#1F1B16">
<div style="max-width:560px;margin:0 auto">
<h1 style="font-family:Georgia,serif;font-weight:500;font-size:24px;margin:0 0 16px">${escape(heading)}</h1>
${p(escape(summary))}
${
  top.length
    ? `${p("<strong>What people asked most</strong>", ";margin-bottom:8px")}<ol style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;margin:0 0 16px;padding-left:22px">${top
        .map((q) => `<li>${escape(q.text)}${q.n > 1 ? ` <span style="color:#8A8178">(${q.n})</span>` : ""}</li>`)
        .join("")}</ol>`
    : ""
}
${gap ? `<div style="border:1px solid #E8A33D;border-radius:8px;padding:16px;margin:0 0 16px">${p(escape(gap))}${button("Add the answer", gapUrl)}</div>` : ""}
${p(`<a href="${escape(`${o.appUrl}/inbox`)}" style="color:${escape(color)}">Open your inbox</a>`)}
<p style="font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:#8A8178;margin:24px 0 0">You get this every Monday. To stop it, turn off “Weekly summary” in <a href="${escape(settingsUrl)}" style="color:#8A8178">Settings</a>.<br>${escape(sender)}</p>
</div></div>`;
  return { subject, text, html };
}
