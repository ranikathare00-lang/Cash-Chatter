import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey, useLinkClerkIdentity } from "@workspace/api-client-react";
import { useSupabaseAuth } from "@/lib/supabase-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { msg, tr, useI18n } from "@/i18n";
import { PublicLanguageBar } from "@/components/LanguageSelect";
import { setSelectedStoreId } from "@/lib/active-store";

type Mode = "link" | "create";

function getErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: unknown }).data;
    if (data && typeof data === "object" && "error" in data &&
      typeof (data as { error?: unknown }).error === "string") {
      return tr((data as { error: string }).error);
    }
  }
  return msg("Could not connect this sign-in. Check the details and try again.");
}

export default function ConnectAccount() {
  const { t } = useI18n();
  const { isLoaded, isSignedIn, signOut, getAccessToken } = useSupabaseAuth();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>("link");
  const [mobile, setMobile] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [confirmCreate, setConfirmCreate] = useState(false);
  const [error, setError] = useState("");
  const linkIdentity = useLinkClerkIdentity();

  useEffect(() => {
    if (isLoaded && !isSignedIn) setLocation("/sign-in");
  }, [isLoaded, isSignedIn, setLocation]);

  if (!isLoaded || !isSignedIn) {
    return <div className="flex min-h-[100dvh] items-center justify-center text-muted-foreground">{t("Loading secure sign-in…")}</div>;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!/^\d{10}$/.test(mobile)) {
      setError(t("Enter the 10-digit mobile number for your Cash Chatter account."));
      return;
    }
    if (!/^\d{6}$/.test(pin)) {
      setError(mode === "link"
        ? t("Enter the existing account’s six-digit PIN.")
        : t("Choose an exactly six-digit PIN."));
      return;
    }
    if (mode === "create" && pin !== confirmPin) {
      setError(t("The new PINs do not match."));
      return;
    }
    if (mode === "create" && !confirmCreate) {
      setError(t("Confirm that you want to create a new Cash Chatter account."));
      return;
    }

    const token = await getAccessToken();
    linkIdentity.mutate({
      data: { mode, mobile, pin },
      ...(token ? { request: { headers: { Authorization: `Bearer ${token}` } } } : {}),
    } as Parameters<typeof linkIdentity.mutate>[0], {
      onSuccess: user => {
        queryClient.clear();
        queryClient.setQueryData(getGetMeQueryKey(), user);
        setSelectedStoreId(null);
        setLocation("/stores");
      },
      onError: failure => setError(t(getErrorMessage(failure))),
    });
  }

  async function switchToPhonePin() {
    await signOut();
    setLocation("/login");
  }

  return (
    <main className="relative flex min-h-[100dvh] items-center justify-center bg-background px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[calc(5rem+env(safe-area-inset-top))]">
      <PublicLanguageBar />
      <section className="w-full max-w-[440px] border border-border bg-card p-6 sm:p-9">
        <div aria-hidden="true" className="mx-auto mb-6 flex size-12 rotate-3 items-center justify-center border-2 border-primary font-serif text-[32px] italic leading-none">C</div>
        <h1 className="mb-2 text-center font-serif text-3xl">{t("Connect your account.")}</h1>
        <p className="mb-7 text-center text-sm text-muted-foreground">
          {t("Your email or Google sign-in is verified. Connect it to your existing cash book, or create a new account.")}
        </p>

        <div className="mb-6 grid grid-cols-2 border border-border">
          <button
            type="button"
            aria-pressed={mode === "link"}
            onClick={() => { setMode("link"); setConfirmCreate(false); setError(""); }}
            className={`min-h-11 px-3 text-sm ${mode === "link" ? "bg-primary text-primary-foreground" : "bg-background text-foreground"}`}
          >
            {t("Link existing")}
          </button>
          <button
            type="button"
            aria-pressed={mode === "create"}
            onClick={() => { setMode("create"); setConfirmCreate(false); setError(""); }}
            className={`min-h-11 border-l border-border px-3 text-sm ${mode === "create" ? "bg-primary text-primary-foreground" : "bg-background text-foreground"}`}
          >
            {t("Create new")}
          </button>
        </div>

        <form onSubmit={submit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="connect-mobile">{t("Mobile number")}</Label>
            <Input
              id="connect-mobile"
              type="tel"
              inputMode="numeric"
              autoComplete="tel"
              maxLength={10}
              placeholder={t("10 digit number")}
              value={mobile}
              onChange={event => setMobile(event.target.value.replace(/\D/g, "").slice(0, 10))}
              required
            />
          </div>
          {mode === "create" && (
            <div className="space-y-2">
              <Label htmlFor="confirm-connect-pin">{t("Confirm 6-digit PIN")}</Label>
              <Input
                id="confirm-connect-pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                placeholder="••••••"
                value={confirmPin}
                onChange={event => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                required
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="connect-pin">{mode === "link" ? t("Existing 6-digit PIN") : t("Choose a 6-digit PIN")}</Label>
            <Input
              id="connect-pin"
              type="password"
              inputMode="numeric"
              autoComplete={mode === "link" ? "current-password" : "new-password"}
              maxLength={6}
              placeholder="••••••"
              value={pin}
              onChange={event => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
              required
            />
          </div>
          {mode === "link" ? (
            <p className="text-xs text-muted-foreground">
              {t("This verifies ownership of the existing cash book. If you cannot sign in with your PIN, reset it using the verified email or linked Google sign-in.")}
            </p>
          ) : (
            <label className="flex items-start gap-3 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={confirmCreate}
                onChange={event => setConfirmCreate(event.target.checked)}
                className="mt-1 accent-primary"
              />
              <span>{t("I confirm this number is correct and I want to create a new Cash Chatter account.")}</span>
            </label>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full rounded-none" disabled={linkIdentity.isPending}>
            {linkIdentity.isPending
              ? t("Connecting…")
              : mode === "link" ? t("Link existing account") : t("Create account and link")}
          </Button>
        </form>

        <div className="mt-6 flex flex-col gap-3 text-center text-xs">
          <button type="button" className="text-muted-foreground underline underline-offset-4" onClick={switchToPhonePin}>
            {t("Use phone and PIN instead")}
          </button>
          <button type="button" className="text-muted-foreground underline underline-offset-4" onClick={() => { void signOut().then(() => setLocation("/")); }}>
            {t("Sign out of email or Google")}
          </button>
        </div>
      </section>
    </main>
  );
}
