/** Languages Ostel knows by name (AI instructions, inbox labels). Widget UI strings cover WIDGET_LANGS. */
export const LANGUAGE_NAMES: Record<string, string> = {
  en: "English", es: "Spanish", fr: "French", de: "German", pt: "Portuguese", it: "Italian", nl: "Dutch",
  ru: "Russian", uk: "Ukrainian", pl: "Polish", tr: "Turkish", sv: "Swedish", zh: "Chinese", ja: "Japanese",
  ko: "Korean", ar: "Arabic", hi: "Hindi", he: "Hebrew", el: "Greek", th: "Thai", vi: "Vietnamese", id: "Indonesian",
};

export const WIDGET_LANGS = ["en", "es", "fr", "de", "pt", "it", "nl", "ru", "zh", "ja", "ar"] as const;

/** "es-MX" / "ES_mx" → "es" when known; otherwise null. */
export function normalizeLang(tag: string | null | undefined): string | null {
  const base = tag?.trim().toLowerCase().split(/[-_]/)[0];
  return base && base in LANGUAGE_NAMES ? base : null;
}

export const languageName = (code: string | null | undefined) => (code && LANGUAGE_NAMES[code]) || null;
