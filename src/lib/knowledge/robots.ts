export type Robots = { isAllowed: (path: string) => boolean; sitemaps: string[] };

type Rule = { allow: boolean; pattern: string };

const toRegex = (pattern: string) =>
  new RegExp(
    "^" +
      pattern
        .replace(/[.+?^{}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")
        .replace(/\\\$$|\$$/, "$"),
  );

/**
 * Minimal robots.txt (RFC 9309): picks the group for our agent token, else `*`;
 * longest matching rule wins, Allow wins ties; `*` and `$` wildcards.
 */
export function parseRobots(text: string, agent = "bellhopbot"): Robots {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  const sitemaps: string[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      if (!lastWasAgent || !current) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (current && (key === "allow" || key === "disallow") && value) current.rules.push({ allow: key === "allow", pattern: value });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  const rules = chosen.flatMap((g) => g.rules).map((r) => ({ ...r, re: toRegex(r.pattern) }));

  return {
    sitemaps,
    isAllowed(path: string) {
      let best: { allow: boolean; len: number } | null = null;
      for (const r of rules) {
        if (!r.re.test(path)) continue;
        if (!best || r.pattern.length > best.len || (r.pattern.length === best.len && r.allow))
          best = { allow: r.allow, len: r.pattern.length };
      }
      return best?.allow ?? true;
    },
  };
}
