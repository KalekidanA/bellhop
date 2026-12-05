export type UnansweredItem = { id: string; question: string; at: Date; lexemes?: string[] };
export type QuestionGroup = { key: string; text: string; count: number; ids: string[]; lastAt: Date };

const STOP = new Set(
  "a an and are am any be can could do does did for from get got have has how i if in is it its me my of on or our please the there this to us was we what when where which who why will with would you your yours hi hello hey thanks thank".split(" "),
);

export const normalizeQuestion = (q: string) =>
  q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Fallback when Postgres lexemes aren't available: words minus filler, simple plurals folded. */
export function questionTerms(q: string): string[] {
  const out = new Set<string>();
  for (const w of normalizeQuestion(q).split(" ")) {
    if (!w || STOP.has(w)) continue;
    out.add(w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
  }
  return [...out];
}

function jaccard(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const x of a) if (b.has(x)) shared++;
  return shared / (a.size + b.size - shared);
}

/**
 * Groups unanswered questions: same normalized text, or search terms (FTS lexemes when given)
 * overlapping by at least `threshold` (Jaccard). Biggest groups first, then most recent.
 */
export function groupQuestions(items: UnansweredItem[], threshold = 0.6): QuestionGroup[] {
  type G = QuestionGroup & { terms: Set<string>; newest: Date };
  const groups: G[] = [];
  const byKey = new Map<string, G>();
  const sorted = [...items].sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const item of sorted) {
    const key = normalizeQuestion(item.question);
    if (!key) continue;
    const terms = new Set(item.lexemes?.length ? item.lexemes : questionTerms(item.question));
    let g = byKey.get(key) ?? groups.find((x) => jaccard(x.terms, terms) >= threshold);
    if (!g) {
      g = { key, text: item.question.trim(), count: 0, ids: [], lastAt: item.at, terms, newest: item.at };
      groups.push(g);
    }
    byKey.set(key, g);
    g.count++;
    g.ids.push(item.id);
    if (item.at >= g.newest) {
      g.newest = g.lastAt = item.at;
      g.text = item.question.trim();
    }
  }
  return groups
    .sort((a, b) => b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime())
    .map(({ key, text, count, ids, lastAt }) => ({ key, text: text.slice(0, 300), count, ids, lastAt }));
}
