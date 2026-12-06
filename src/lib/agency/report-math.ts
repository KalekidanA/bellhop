/** The calendar month before `now` (UTC): the period a monthly report covers. */
export function previousMonth(now: Date) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { key: from.toISOString().slice(0, 7), from, to, label: from.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) };
}

/** Most frequent opening questions, lightly normalised. */
export function topQuestions(firstMessages: string[], limit = 5) {
  const counts = new Map<string, { text: string; n: number }>();
  for (const raw of firstMessages) {
    const text = raw.replace(/\s+/g, " ").trim().slice(0, 140);
    if (!text) continue;
    const key = text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").trim();
    const e = counts.get(key);
    if (e) e.n++;
    else counts.set(key, { text, n: 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n).slice(0, limit);
}

export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
