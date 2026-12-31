export interface ModelPack {
  file: string;
  name: string;
  langs: string[];
  mb: number;
}

export const HF_MODELS =
  "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models";

export const PACKS: ModelPack[] = [
  { file: "en-ru-uk.tzf", name: "English, Russian, Ukrainian", langs: ["en", "ru", "uk"], mb: 33.4 },
  { file: "en-es-it-pt.tzf", name: "Spanish, Italian, Portuguese", langs: ["es", "it", "pt"], mb: 32.2 },
  { file: "fr-de.tzf", name: "French, German", langs: ["fr", "de"], mb: 32.3 },
  { file: "pl-cs-sk.tzf", name: "Polish, Czech, Slovak", langs: ["pl", "cs", "sk"], mb: 31.8 },
  { file: "tr-az.tzf", name: "Turkish, Azerbaijani", langs: ["tr", "az"], mb: 31.3 },
  { file: "id-ms.tzf", name: "Indonesian, Malay", langs: ["id", "ms"], mb: 31.3 },
  { file: "ar.tzf", name: "Arabic", langs: ["ar"], mb: 31.3 },
  { file: "hi-mr-ur.tzf", name: "Hindi, Marathi, Urdu", langs: ["hi", "mr", "ur"], mb: 31.8 },
  { file: "zh.tzf", name: "Chinese", langs: ["zh-Hans", "zh-Hant"], mb: 37.2 },
  { file: "ja.tzf", name: "Japanese", langs: ["ja"], mb: 37.0 },
  { file: "ko.tzf", name: "Korean", langs: ["ko"], mb: 36.0 },
  { file: "vi.tzf", name: "Vietnamese", langs: ["vi"], mb: 35.1 },
  { file: "nl-sv-no-da-is-af.tzf", name: "Dutch and Nordic", langs: ["nl", "sv", "da", "no-Bokmål"], mb: 36.5 },
  { file: "fa.tzf", name: "Persian", langs: ["fa"], mb: 35.8 },
  { file: "bn.tzf", name: "Bengali", langs: ["bn"], mb: 34.2 },
];

export const LANG_LABELS: Record<string, string> = {
  en: "English",
  es: "Spanish",
  ru: "Russian",
  uk: "Ukrainian",
  it: "Italian",
  pt: "Portuguese",
  fr: "French",
  de: "German",
  pl: "Polish",
  cs: "Czech",
  sk: "Slovak",
  tr: "Turkish",
  az: "Azerbaijani",
  id: "Indonesian",
  ms: "Malay",
  ar: "Arabic",
  hi: "Hindi",
  mr: "Marathi",
  ur: "Urdu",
  "zh-Hans": "Chinese (Simplified)",
  "zh-Hant": "Chinese (Traditional)",
  ja: "Japanese",
  ko: "Korean",
  vi: "Vietnamese",
  nl: "Dutch",
  sv: "Swedish",
  da: "Danish",
  "no-Bokmål": "Norwegian",
  fa: "Persian",
  bn: "Bengali",
};

export function packForLang(lang: string): ModelPack | undefined {
  const base = lang.split("-")[0].toLowerCase();
  return PACKS.find((pack) => pack.langs.some((code) => code === lang || code.split("-")[0] === base));
}

export function codeForPack(pack: ModelPack, lang: string): string {
  if (pack.langs.includes(lang)) return lang;
  const base = lang.split("-")[0].toLowerCase();
  return pack.langs.find((code) => code.split("-")[0] === base) ?? pack.langs[0];
}

export const DETECT_LANGS = [
  "en", "es", "ru", "uk", "it", "pt", "fr", "de", "pl", "tr", "id", "ar", "hi", "zh", "ja", "ko", "vi", "nl", "fa", "bn",
];

export function labelFor(lang: string): string {
  return LANG_LABELS[lang] ?? lang;
}
