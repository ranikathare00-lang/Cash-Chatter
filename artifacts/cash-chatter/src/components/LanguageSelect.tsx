import { Languages } from "lucide-react";
import { LANGUAGES, useI18n, type LanguageCode } from "@/i18n";

/**
 * Native select: best accessibility and the iOS wheel picker. 16px text avoids
 * Safari focus zoom. `iconOnly` renders a 44px icon button with the select
 * layered invisibly on top, for tight mobile headers.
 */
export function LanguageSelect({ className = "", iconOnly = false, testId = "select-language" }: { className?: string; iconOnly?: boolean; testId?: string }) {
  const { lang, setLang, t } = useI18n();
  const current = LANGUAGES.find((l) => l.code === lang) ?? LANGUAGES[0];
  const options = LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.label}</option>);
  if (iconOnly) {
    return (
      <label className={`relative flex size-11 shrink-0 items-center justify-center rounded-lg border border-border text-foreground focus-within:ring-2 focus-within:ring-primary ${className}`} title={t("Language")}>
        <span className="sr-only">{t("Language")}: {current.label}</span>
        <Languages size={19} aria-hidden="true" />
        <select
          data-testid={testId}
          value={lang}
          onChange={(event) => setLang(event.target.value as LanguageCode)}
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 text-base"
        >
          {options}
        </select>
      </label>
    );
  }
  return (
    <label className={`relative inline-flex min-h-11 items-center ${className}`}>
      <span className="sr-only">{t("Language")}</span>
      <Languages size={16} aria-hidden="true" className="pointer-events-none absolute left-3 text-muted-foreground" />
      <select
        data-testid={testId}
        value={lang}
        onChange={(event) => setLang(event.target.value as LanguageCode)}
        className="min-h-11 appearance-none rounded-md border border-border bg-card pl-9 pr-8 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {options}
      </select>
      <svg aria-hidden="true" viewBox="0 0 10 6" className="pointer-events-none absolute right-3 h-1.5 w-2.5 text-muted-foreground"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
    </label>
  );
}

export default LanguageSelect;

/** Top-right language picker for public pages (landing, login, sign-in, connect account). Respects iOS safe areas. */
export function PublicLanguageBar({ testId = "select-language-public" }: { testId?: string }) {
  return (
    <div className="absolute right-[max(1rem,env(safe-area-inset-right))] top-[max(1rem,env(safe-area-inset-top))] z-30">
      <LanguageSelect testId={testId} />
    </div>
  );
}
