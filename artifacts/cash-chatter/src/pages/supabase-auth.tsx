import { useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PublicLanguageBar } from "@/components/LanguageSelect";
import { useI18n } from "@/i18n";
import { isSupabaseConfigured, supabase, useSupabaseAuth } from "@/lib/supabase-auth";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function AuthCard({ mode }: { mode: "sign-in" | "sign-up" }) {
  const { t } = useI18n();
  const [, setLocation] = useLocation();
  const { isSignedIn, sessionExchangeError, signOut } = useSupabaseAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function handleEmailSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!supabase) {
      setError("Supabase email sign-in is not configured in environment variables.");
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || password.length < 6) {
      setError("Enter a valid email address and a password of at least 6 characters.");
      return;
    }

    setLoading(true);
    try {
      if (mode === "sign-in") {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });
        if (signInError) {
          setError(signInError.message);
        }
      } else {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}${basePath}/sign-in`,
          },
        });
        if (signUpError) {
          setError(signUpError.message);
        } else if (!data.session) {
          setNotice(t("Check your email for a confirmation link before signing in."));
        }
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    setError("");
    setNotice("");
    if (!supabase) {
      setError("Supabase Google sign-in is not configured in environment variables.");
      return;
    }

    setGoogleLoading(true);
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}${basePath}/sign-in`,
        },
      });
      if (oauthError) {
        setError(oauthError.message);
        setGoogleLoading(false);
      }
    } catch {
      setError("Could not start Google sign-in.");
      setGoogleLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center bg-background px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-[calc(5rem+env(safe-area-inset-top))]">
      <PublicLanguageBar testId={mode === "sign-in" ? "select-language-sign-in" : "select-language-sign-up"} />
      <section className="w-[440px] max-w-full border border-border bg-card p-6 text-foreground sm:p-9">
        <div
          aria-hidden="true"
          className="mx-auto mb-6 flex size-10 rotate-3 items-center justify-center border-2 border-primary font-serif text-2xl italic leading-none"
        >
          C
        </div>
        <h1 className="mb-2 text-center font-serif text-3xl">
          {mode === "sign-in" ? t("Sign in to Cash Chatter") : t("Create Cash Chatter account")}
        </h1>
        <p className="mb-7 text-center text-sm text-muted-foreground">
          {mode === "sign-in"
            ? t("Continue with your email or Google account.")
            : t("Register with an email address or Google account.")}
        </p>

        {!isSupabaseConfigured ? (
          <p role="alert" className="mb-5 border border-border bg-background p-3 text-sm text-muted-foreground">
            {t("Email and Google sign-in require VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY. You can still sign in with your mobile number and 6-digit PIN.")}
          </p>
        ) : null}

        <Button
          type="button"
          variant="outline"
          className="h-12 w-full rounded-none border-border hover:bg-muted"
          disabled={googleLoading || loading || !isSupabaseConfigured}
          onClick={handleGoogleSignIn}
        >
          {googleLoading ? t("Connecting…") : t("Continue with Google")}
        </Button>

        <div className="my-6 flex items-center gap-3 text-[11px] uppercase tracking-wider text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          <span>{t("or")}</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        <form onSubmit={handleEmailSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="supabase-auth-email" className="font-sans text-xs uppercase tracking-wider">
              {t("Email")}
            </Label>
            <Input
              id="supabase-auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t("you@example.com")}
              className="rounded-none border-border bg-background text-foreground"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="supabase-auth-password" className="font-sans text-xs uppercase tracking-wider">
              {t("Password")}
            </Label>
            <Input
              id="supabase-auth-password"
              type="password"
              autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
              minLength={6}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••"
              className="rounded-none border-border bg-background text-foreground"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {isSignedIn && !sessionExchangeError && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("Connecting your Cash Chatter session…")}
            </p>
          )}
          {sessionExchangeError && (
            <div role="alert" className="space-y-2 border border-destructive/40 bg-background p-3 text-sm text-destructive">
              <p>{sessionExchangeError}</p>
              <button
                type="button"
                className="text-xs underline underline-offset-4"
                onClick={() => void signOut()}
              >
                {t("Sign out and try again")}
              </button>
            </div>
          )}
          {notice && (
            <p role="status" className="text-sm text-profit">
              {notice}
            </p>
          )}

          <Button
            type="submit"
            className="h-12 w-full rounded-none bg-primary text-primary-foreground"
            disabled={loading || googleLoading || !isSupabaseConfigured}
          >
            {loading
              ? t("Please wait…")
              : mode === "sign-in"
                ? t("Sign in")
                : t("Create account")}
          </Button>
        </form>

        <div className="mt-6 flex flex-col gap-3 text-center text-xs text-muted-foreground">
          {mode === "sign-in" ? (
            <button
              type="button"
              className="text-primary underline underline-offset-4"
              onClick={() => setLocation("/sign-up")}
            >
              {t("Need an account? Sign up")}
            </button>
          ) : (
            <button
              type="button"
              className="text-primary underline underline-offset-4"
              onClick={() => setLocation("/sign-in")}
            >
              {t("Already have an account? Sign in")}
            </button>
          )}
          <button
            type="button"
            className="underline underline-offset-4"
            onClick={() => setLocation("/login")}
          >
            {t("Use phone and PIN instead")}
          </button>
        </div>
      </section>
    </div>
  );
}

export function SignInPage() {
  return <AuthCard mode="sign-in" />;
}

export function SignUpPage() {
  return <AuthCard mode="sign-up" />;
}
