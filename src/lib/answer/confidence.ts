const OPEN = "<confidence>";

/** Longest suffix of `s` that is a prefix of `tag` (case-insensitive). */
function partialTagSuffix(s: string, tag: string) {
  const lower = s.toLowerCase();
  for (let len = Math.min(tag.length - 1, s.length); len > 0; len--) {
    if (tag.startsWith(lower.slice(-len))) return len;
  }
  return 0;
}

export function parseConfidence(raw: string): number | null {
  const m = raw.match(/<confidence>\s*([0-9]*\.?[0-9]+)\s*(?:<\/confidence>)?/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
}

/** Removes the confidence tag (and anything after it) from a complete reply. */
export function stripConfidence(raw: string) {
  const i = raw.toLowerCase().indexOf(OPEN);
  return (i >= 0 ? raw.slice(0, i) : raw).trimEnd();
}

/**
 * Streaming filter: feed provider chunks, get back only text that's safe to show.
 * Text that might be the start of a split "<confidence>" tag is held back until it's resolved.
 */
export class ConfidenceFilter {
  private raw = "";
  private emitted = 0;
  private hidden = false;

  push(chunk: string): string {
    this.raw += chunk;
    if (this.hidden) return "";
    const i = this.raw.toLowerCase().indexOf(OPEN, Math.max(0, this.emitted - OPEN.length));
    if (i >= 0) {
      this.hidden = true;
      return this.take(i);
    }
    return this.take(this.raw.length - partialTagSuffix(this.raw, OPEN));
  }

  /** Call at end of stream: releases held-back text that turned out not to be a tag. */
  flush(): string {
    return this.hidden ? "" : this.take(this.raw.length);
  }

  get text() {
    return stripConfidence(this.raw);
  }

  get confidence() {
    return parseConfidence(this.raw);
  }

  private take(end: number) {
    if (end <= this.emitted) return "";
    const out = this.raw.slice(this.emitted, end);
    this.emitted = end;
    return out;
  }
}
