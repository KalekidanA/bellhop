import { normalizeLang } from "./languages";

/**
 * Small, dependency-free language guess: Unicode script first (CJK, Cyrillic, Arabic…), then
 * common-word scores for Latin-script languages. Returns null unless reasonably sure.
 */

const SCRIPTS: [RegExp, string][] = [
  [/[぀-ヿ]/gu, "ja"], // kana (checked before Han)
  [/[가-힯ᄀ-ᇿ]/gu, "ko"],
  [/\p{Script=Han}/gu, "zh"],
  [/\p{Script=Cyrillic}/gu, "ru"],
  [/\p{Script=Arabic}/gu, "ar"],
  [/\p{Script=Devanagari}/gu, "hi"],
  [/\p{Script=Hebrew}/gu, "he"],
  [/\p{Script=Greek}/gu, "el"],
  [/\p{Script=Thai}/gu, "th"],
];

const WORDS: Record<string, string> = {
  en: "the and you do does is are to of how what where when can my i it this that with for have long take your please hi hello thanks would there",
  es: "el la los las de que y en un una es por para con hola cuánto cuanto cómo como dónde donde qué mi gracias está tiene puedo quiero hay usted también",
  fr: "le la les de des et est vous je que en un une pour pas bonjour merci ce avec sur voudrais savoir mon combien où comment",
  de: "der die das und ist sie ich nicht ein eine auch nach wie was mit für hallo danke bitte möchte wissen können mein wo kann",
  pt: "o a os as de que e em um uma é não você vocês olá obrigado obrigada para com do da meu quanto onde como tem",
  it: "il lo la gli le di che e è un una non per con ciao grazie vorrei sapere anche della come quanto dove mio posso",
  nl: "de het een en is ik je jullie niet ook wat hoe van met voor graag weten hallo dank lang duurt wil kan mijn waar",
};
const SETS = Object.fromEntries(Object.entries(WORDS).map(([l, w]) => [l, new Set(w.split(" "))]));
const MARKS: [RegExp, string, number][] = [
  [/[¿¡ñ]/g, "es", 2],
  [/[ãõ]/g, "pt", 2],
  [/ß/g, "de", 2],
  [/[äöü]/g, "de", 1],
  [/[êœùî]/g, "fr", 1],
  [/ij/g, "nl", 0.5],
];

export function detectLanguage(text: string): string | null {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 2) return null;
  for (const [re, lang] of SCRIPTS) {
    const n = text.match(re)?.length ?? 0;
    if (n >= 2 && n * 2 >= letters) {
      if (lang === "ru" && /[іїєґ]/iu.test(text)) return "uk";
      return lang;
    }
  }
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const score: Record<string, number> = {};
  for (const w of words) for (const l in SETS) if (SETS[l]!.has(w)) score[l] = (score[l] ?? 0) + 1;
  const lower = text.toLowerCase();
  for (const [re, l, pts] of MARKS) if (re.test(lower)) score[l] = (score[l] ?? 0) + pts;
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  const [top, second] = ranked;
  if (!top || top[1] < 2 || (second && second[1] >= top[1])) return null;
  return top[0];
}

/** Message text decides; short/unclear messages keep the conversation's language, then the browser's. */
export function resolveVisitorLanguage(o: { text: string; browser?: string | null; previous?: string | null }) {
  return detectLanguage(o.text) ?? o.previous ?? normalizeLang(o.browser) ?? null;
}
