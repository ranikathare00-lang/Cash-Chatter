import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useGetMe, getGetMeQueryKey } from "@workspace/api-client-react";
import { useI18n } from "@/i18n";
import { PublicLanguageBar } from "@/components/LanguageSelect";

export default function Landing() {
  const { t } = useI18n();
  const [, setLocation] = useLocation();
  const { data: user } = useGetMe({
    query: { retry: false, queryKey: getGetMeQueryKey() },
  });

  useEffect(() => {
    if (user) setLocation("/stores");
  }, [user, setLocation]);

  return (
    <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[calc(5rem+env(safe-area-inset-top))] bg-background relative overflow-hidden">
      <PublicLanguageBar testId="select-language-landing" />
      <div className="absolute top-0 left-0 w-full h-full pointer-events-none opacity-20">
        <div className="w-full h-full" style={{ backgroundImage: "repeating-linear-gradient(transparent, transparent 31px, hsl(var(--border)) 31px, hsl(var(--border)) 32px)", backgroundSize: "100% 32px" }}></div>
      </div>

      <div className="z-10 flex flex-col items-center text-center max-w-md w-full">
        <div className="w-16 h-16 border-2 border-primary flex items-center justify-center mb-8 rotate-3">
          <span className="font-serif text-4xl italic leading-none">C</span>
        </div>

        <h1 className="text-5xl md:text-6xl font-serif mb-4 tracking-tight">Cash Chatter</h1>
        <p className="text-lg text-muted-foreground mb-12 max-w-xs leading-relaxed">
          {t("A friendly daily cash book for your business.")}
        </p>

        <Link
          data-testid="link-start-now"
          href="/login"
          className="flex min-h-12 w-full max-w-xs items-center justify-center bg-primary text-primary-foreground py-4 text-center font-medium border border-primary hover:bg-transparent hover:text-primary transition-colors duration-200"
        >
          {t("Start Now")}
        </Link>
      </div>
    </div>
  );
}
