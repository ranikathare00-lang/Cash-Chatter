export const LANGUAGES = [
  { code: "en", label: "English", english: "English", intl: "en-IN" },
  { code: "hi", label: "हिन्दी", english: "Hindi", intl: "hi-IN" },
  { code: "kn", label: "ಕನ್ನಡ", english: "Kannada", intl: "kn-IN" },
  { code: "mr", label: "मराठी", english: "Marathi", intl: "mr-IN" },
  { code: "ta", label: "தமிழ்", english: "Tamil", intl: "ta-IN" },
  { code: "te", label: "తెలుగు", english: "Telugu", intl: "te-IN" },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]["code"];
export const DEFAULT_LANGUAGE: LanguageCode = "en";
export const LANGUAGE_STORAGE_KEY = "cash-chatter-language";

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === "string" && LANGUAGES.some((l) => l.code === value);
}

/** Latin digits are forced so amounts stay unambiguous in every script. */
export function intlLocale(code: LanguageCode): string {
  const lang = LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
  return `${lang.intl}-u-nu-latn`;
}
