import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

export type Extracted = { title: string; text: string; links: string[] };

const NOISE = "script,style,noscript,template,svg,iframe,form,nav,footer,header,aside,[role=navigation],[role=banner],[role=contentinfo],[aria-hidden=true]";
const BLOCK = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "UL", "OL", "LI", "TABLE", "TR", "BLOCKQUOTE", "PRE", "DL", "DT", "DD", "FIGURE", "FIGCAPTION", "BR", "HR"]);

type El = { tagName?: string; nodeType: number; textContent: string | null; childNodes: ArrayLike<El> };

// Readability's HTML → plain text with headings as markdown, so the chunker can keep a heading path.
function toText(root: El): string {
  const out: string[] = [];
  let line = "";
  const flush = () => {
    const t = line.replace(/\s+/g, " ").trim();
    if (t) out.push(t);
    line = "";
  };
  const walk = (node: El) => {
    if (node.nodeType === 3) {
      line += node.textContent ?? "";
      return;
    }
    const tag = node.tagName?.toUpperCase() ?? "";
    const h = /^H([1-6])$/.exec(tag);
    if (h) {
      flush();
      const t = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t) out.push(`${"#".repeat(Number(h[1]))} ${t}`);
      return;
    }
    if (tag === "PRE") {
      flush();
      out.push(node.textContent ?? "");
      return;
    }
    const block = BLOCK.has(tag);
    if (block) flush();
    if (tag === "LI") line += "- ";
    if (tag === "TD" || tag === "TH") line += " | ";
    for (const child of Array.from(node.childNodes)) walk(child);
    if (block) flush();
  };
  walk(root);
  flush();
  return out.join("\n\n");
}

export function extractHtml(html: string, pageUrl: string): Extracted {
  const { document } = parseHTML(html);
  const links: string[] = [];
  for (const a of Array.from(document.querySelectorAll("a[href]"))) {
    try {
      links.push(new URL(a.getAttribute("href") ?? "", pageUrl).href);
    } catch {}
  }
  const pageTitle = document.querySelector("title")?.textContent?.trim() ?? "";
  for (const el of Array.from(document.querySelectorAll(NOISE))) el.remove();

  const article = new Readability(document as unknown as Document, { serializer: (n) => n, charThreshold: 200 }).parse();
  let text = "";
  let title = pageTitle;
  if (article?.content) {
    text = toText(article.content as unknown as El);
    title = article.title?.trim() || pageTitle;
  }
  // Readability gives up on short pages (pricing, contact); fall back to the cleaned body.
  if (text.length < 200) {
    const { document: fresh } = parseHTML(html);
    for (const el of Array.from(fresh.querySelectorAll(NOISE))) el.remove();
    const body = fresh.querySelector("main") ?? fresh.body;
    if (body) {
      const fallback = toText(body as unknown as El);
      if (fallback.length > text.length) text = fallback;
    }
  }
  if (title && !text.startsWith("# ")) text = `# ${title}\n\n${text}`;
  return { title: title || pageUrl, text: text.trim(), links };
}
