import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY, LANGUAGES, intlLocale, isLanguageCode, type LanguageCode } from "./languages";
import en from "./locales/en";
import hi from "./locales/hi";
import kn from "./locales/kn";
import mr from "./locales/mr";
import ta from "./locales/ta";
import te from "./locales/te";

export type Dictionary = Partial<Record<string, string>>;
export type Vars = Record<string, string | number | null | undefined>;

/**
 * Keys are the English source strings (gettext style), so English is the
 * fallback by construction. Translation files only list translated keys.
 */
const dictionaries: Record<LanguageCode, Dictionary> = { en, hi, kn, mr, ta, te };

/** Marks a string for extraction when it is stored in a constant and translated later with t(). */
export const msg = <T extends string>(key: T): T => key;

function interpolate(template: string, vars?: Vars) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined || value === null ? match : String(value);
  });
}

function readStoredLanguage(): LanguageCode {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguageCode(stored)) return stored;
  } catch { /* storage unavailable (private mode) */ }
  return DEFAULT_LANGUAGE;
}

/** Interpolate React nodes (links, bold text) into a translated sentence without string concatenation. */
export function richText(template: string, nodes: Record<string, ReactNode>): ReactNode {
  return template.split(/(\{\w+\})/g).map((part, index) => {
    const match = /^\{(\w+)\}$/.exec(part);
    return <Fragment key={index}>{match && match[1] in nodes ? nodes[match[1]] : part}</Fragment>;
  });
}

let activeLang: LanguageCode = DEFAULT_LANGUAGE;
/** Translate outside React (e.g. module-level API error helpers) using the current UI language. */
export const tr = (key: string, vars?: Vars) => translate(activeLang, key, vars);
export const getCurrentLanguage = () => activeLang;

export function translate(lang: LanguageCode, key: string, vars?: Vars) {
  const value = dictionaries[lang]?.[key];
  const fallback = dictionaries.en[key];
  return interpolate(typeof value === "string" && value.length ? value : typeof fallback === "string" && fallback.length ? fallback : key, vars);
}

function buildApi(lang: LanguageCode) {
  const locale = intlLocale(lang);
  const plural = new Intl.PluralRules(locale);
  const t = (key: string, vars?: Vars) => translate(lang, key, vars);
  const number = (value: number, options?: Intl.NumberFormatOptions) => value.toLocaleString(locale, options);
  return {
    lang,
    locale,
    t,
    /** Plural helper: pass English singular and plural keys; {count} is formatted per locale. */
    tn: (count: number, one: string, other: string, vars?: Vars) =>
      t(plural.select(count) === "one" ? one : other, { ...vars, count: number(count) }),
    number,
    rich: (key: string, nodes: Record<string, ReactNode>, vars?: Vars) => richText(t(key, vars), nodes),
    /** Display-only INR formatting. Never use the output for maths. */
    money: (value: number, fractionDigits?: number) =>
      `₹${value.toLocaleString(locale, fractionDigits === undefined ? { maximumFractionDigits: 2 } : { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits })}`,
    currency: (value: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value),
    date: (value: Date | string | number, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) => {
      const d = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
      return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString(locale, options);
    },
    dateTime: (value: Date | string | number, options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }) => {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString(locale, options);
    },
    monthYear: (value: Date) => value.toLocaleDateString(locale, { month: "long", year: "numeric" }),
    monthShort: (value: Date) => value.toLocaleDateString(locale, { month: "short", year: "2-digit" }),
  };
}

type I18nApi = ReturnType<typeof buildApi> & { setLang: (code: LanguageCode) => void };

const I18nContext = createContext<I18nApi | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<LanguageCode>(readStoredLanguage);

  const setLang = useCallback((code: LanguageCode) => {
    if (!isLanguageCode(code)) return;
    setLangState(code);
    try { localStorage.setItem(LANGUAGE_STORAGE_KEY, code); } catch { /* ignore */ }
  }, []);

  activeLang = lang;
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dataset.script = lang === "hi" || lang === "mr" ? "deva" : lang === "en" ? "latn" : lang;
  }, [lang]);

  // Keep tabs in sync when the language is changed elsewhere.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === LANGUAGE_STORAGE_KEY && isLanguageCode(event.newValue)) setLangState(event.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo(() => ({ ...buildApi(lang), setLang }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

const fallbackApi: I18nApi = { ...buildApi(DEFAULT_LANGUAGE), setLang: () => undefined };

export function useI18n(): I18nApi {
  return useContext(I18nContext) ?? fallbackApi;
}

export { LANGUAGES, type LanguageCode };
