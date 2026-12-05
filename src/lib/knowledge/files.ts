import type { KnowledgeSourceType } from "@/generated/prisma/enums";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 500;

export function fileType(name: string): KnowledgeSourceType | null {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "pdf") return "PDF";
  if (ext === "md" || ext === "markdown" || ext === "mdx") return "MARKDOWN";
  if (ext === "txt") return "TEXT";
  return null;
}

async function pdfText(bytes: Uint8Array) {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes, { maxImageSize: 0 });
  if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`PDFs are limited to ${MAX_PDF_PAGES} pages.`);
  const work = extractText(pdf, { mergePages: true }).then((r) => r.text as string);
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Reading the PDF took too long.")), 30_000).unref());
  return Promise.race([work, timeout]);
}

/** Plain text of an uploaded file (markdown kept as-is so headings drive chunking). */
export async function extractFileText(type: KnowledgeSourceType, bytes: Uint8Array): Promise<string> {
  const text = type === "PDF" ? await pdfText(bytes) : new TextDecoder("utf-8").decode(bytes);
  return text.replace(/\u0000/g, "").trim();
}
