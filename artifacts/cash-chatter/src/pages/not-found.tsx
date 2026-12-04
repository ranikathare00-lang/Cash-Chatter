import { Link } from "wouter";
import { useI18n } from "@/i18n";
import { PublicLanguageBar } from "@/components/LanguageSelect";

export default function NotFound() {
  const { t } = useI18n();
  return (
    <main className="relative flex min-h-[100dvh] w-full items-center justify-center bg-background px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[calc(5rem+env(safe-area-inset-top))]">
      <PublicLanguageBar testId="select-language-404" />
      <section className="w-full max-w-md border border-border bg-card p-8 text-center">
        <div aria-hidden="true" className="mx-auto mb-6 flex size-12 rotate-3 items-center justify-center border-2 border-primary font-serif text-[32px] italic leading-none">C</div>
        <p className="numeric text-xs text-muted-foreground">404</p>
        <h1 className="mt-2 font-serif text-3xl">{t("This page is not in the book.")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{t("The link may be old or mistyped. Your records are safe.")}</p>
        <Link href="/" className="mt-7 inline-flex min-h-11 items-center justify-center border border-primary bg-primary px-6 text-sm text-primary-foreground transition-colors hover:bg-transparent hover:text-primary">
          {t("Back to start")}
        </Link>
      </section>
    </main>
  );
}
