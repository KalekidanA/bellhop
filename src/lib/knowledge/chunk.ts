export type Chunk = { heading: string | null; content: string; tokenCount: number; position: number };
export type ChunkOptions = { maxTokens?: number; overlapTokens?: number };

// ~4 characters per token for English text; close enough for budgeting without a tokenizer dep.
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

type Section = { path: string[]; body: string };

// Split markdown-ish text into sections keyed by their heading path ("Guide > Setup > Install").
export function splitSections(text: string): Section[] {
  const sections: Section[] = [];
  const stack: { level: number; title: string }[] = [];
  let lines: string[] = [];
  let inFence = false;
  const flush = () => {
    const body = lines.join("\n").trim();
    if (body) sections.push({ path: stack.map((h) => h.title), body });
    lines = [];
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) {
      lines.push(line);
      continue;
    }
    flush();
    const level = m[1]!.length;
    while (stack.length && stack.at(-1)!.level >= level) stack.pop();
    stack.push({ level, title: m[2]! });
  }
  flush();
  return sections;
}

function splitByWords(text: string, maxTokens: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    // A single word longer than the budget is hard-cut.
    for (let w = word; w; w = w.slice(maxTokens * 4)) {
      const piece = w.slice(0, maxTokens * 4);
      const next = cur ? `${cur} ${piece}` : piece;
      if (estimateTokens(next) > maxTokens && cur) {
        out.push(cur);
        cur = piece;
      } else cur = next;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// Paragraphs, then sentences, then words, so every unit fits in maxTokens.
function units(body: string, maxTokens: number): string[] {
  const out: string[] = [];
  for (const para of body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
    if (estimateTokens(para) <= maxTokens) {
      out.push(para);
      continue;
    }
    for (const sentence of para.split(/(?<=[.!?])\s+/)) {
      if (estimateTokens(sentence) <= maxTokens) out.push(sentence);
      else out.push(...splitByWords(sentence, maxTokens));
    }
  }
  return out;
}

const SEP = "\n\n";

// Trailing text of a chunk, at most `tokens` long, cut on a word boundary.
function tail(parts: string[], tokens: number): string[] {
  const out: string[] = [];
  for (const part of [...parts].reverse()) {
    if (estimateTokens([part, ...out].join(SEP)) <= tokens) {
      out.unshift(part);
      continue;
    }
    if (out.length === 0) {
      const words = part.split(/\s+/);
      const kept: string[] = [];
      for (const word of words.reverse()) {
        if (estimateTokens([word, ...kept].join(" ")) > tokens) break;
        kept.unshift(word);
      }
      if (kept.length) out.unshift(kept.join(" "));
    }
    break;
  }
  return out;
}

/**
 * ~maxTokens chunks with overlapTokens of trailing context repeated at the start of the next chunk.
 * Chunks never span two sections, so each keeps one heading path.
 */
export function chunkText(text: string, opts: ChunkOptions = {}): Chunk[] {
  const max = opts.maxTokens ?? 500;
  const overlap = Math.min(opts.overlapTokens ?? 60, Math.floor(max / 2));
  const chunks: Chunk[] = [];
  for (const section of splitSections(text)) {
    const heading = section.path.length ? section.path.join(" > ") : null;
    let cur: string[] = [];
    let fresh = false; // cur holds content not yet emitted
    const emit = () => {
      const content = cur.join(SEP);
      chunks.push({ heading, content, tokenCount: estimateTokens(content), position: chunks.length });
    };
    for (const unit of units(section.body, max - overlap)) {
      if (fresh && estimateTokens([...cur, unit].join(SEP)) > max) {
        emit();
        cur = tail(cur, overlap);
      }
      cur.push(unit);
      fresh = true;
    }
    if (fresh) emit();
  }
  return chunks;
}
