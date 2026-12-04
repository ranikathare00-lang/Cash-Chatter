import { useState, useEffect, useCallback, useRef } from "react";
import { useLocation } from "wouter";
import {
  useCompletePinRecovery, useLogin, useRegister, useRequestPinRecovery,
  useResendRegistrationCode, useUpgradeLegacyPin,
  useGetMe, getGetMeQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { setSelectedStoreId } from "@/lib/active-store";
import { trackEvent } from "@/lib/analytics";
import { PublicLanguageBar } from "@/components/LanguageSelect";
import { tr, useI18n } from "@/i18n";
import { normalizeIndianMobile } from "@/lib/indian-mobile";

function registrationErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: unknown }).data;
    if (data && typeof data === "object" && "error" in data &&
      typeof (data as { error?: unknown }).error === "string") {
      return tr((data as { error: string }).error);
    }
  }
  return fallback;
}

export default function Login() {
  const { t } = useI18n();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [mobile, setMobile] = useState("");
  const [pin, setPin] = useState("");
  const [pinUpgradeOpen, setPinUpgradeOpen] = useState(false);
  const [legacyPin, setLegacyPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmNewPin, setConfirmNewPin] = useState("");
  const [upgradeError, setUpgradeError] = useState("");
  const [email, setEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [confirmCreate, setConfirmCreate] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [pinRecoveryOpen, setPinRecoveryOpen] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [recoveryNewPin, setRecoveryNewPin] = useState("");
  const [recoveryConfirmPin, setRecoveryConfirmPin] = useState("");
  const [recoveryCodeSent, setRecoveryCodeSent] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const mobileForApi = normalizeIndianMobile(mobile);
  const openedStorePickerForUser = useRef<number | null>(null);

  const { data: user } = useGetMe({
    query: { retry: false, queryKey: getGetMeQueryKey() },
  });

  const enterStorePicker = useCallback((account: { id: number; mobile: string }) => {
    openedStorePickerForUser.current = account.id;
    queryClient.clear();
    queryClient.setQueryData(getGetMeQueryKey(), account);
    setSelectedStoreId(null);
    setLocation("/stores");
  }, [queryClient, setLocation]);

  useEffect(() => {
    if (user && openedStorePickerForUser.current !== user.id) enterStorePicker(user);
  }, [user, enterStorePicker]);

  const loginMutation = useLogin();
  const upgradeLegacyPinMutation = useUpgradeLegacyPin();
  const registerMutation = useRegister();
  const resendRegistrationCodeMutation = useResendRegistrationCode();
  const requestPinRecoveryMutation = useRequestPinRecovery();
  const completePinRecoveryMutation = useCompletePinRecovery();
  const registrationPending = registerMutation.isPending || resendRegistrationCodeMutation.isPending;

  const finishLogin = (result: {
    user: { id: number; mobile: string } | null;
    isNewUser: boolean;
    requiresConfirmation: boolean;
  }) => {
    if (result.requiresConfirmation) {
      setConfirmCreate(true);
      return;
    }
    if (!result.user) return;
    setConfirmCreate(false);
    trackEvent(result.isNewUser ? "account_created" : "account_login_succeeded", {
      method: "phone_pin",
    });
    enterStorePicker(result.user);
  };

  const handleLoginError = (error: unknown) => {
    toast({
      title: t("Login failed"),
      description: registrationErrorMessage(
        error,
        t("Incorrect mobile number or PIN"),
      ),
      variant: "destructive",
    });
  };

  const finishRegistration = (result: {
    user: { id: number; mobile: string } | null;
    verificationRequired: boolean;
    verificationSkipped: boolean;
  }, emailVerified = false) => {
    if (result.verificationRequired) {
      setVerificationPending(true);
      setVerificationCode("");
      toast({
        title: t("Check your email"),
        description: t("Enter the verification code sent to {email}.", { email: email.trim() }),
      });
      return;
    }
    if (!result.user) return;
    setConfirmCreate(false);
    setVerificationPending(false);
    trackEvent("account_created", { method: emailVerified ? "phone_pin_email" : "phone_pin" });
    enterStorePicker(result.user);
    if (result.verificationSkipped) {
      toast({
        title: t("Account created"),
        description: t("Email verification wasn't available, so your account was created without it."),
      });
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setConfirmCreate(false);
    setEmail("");
    setVerificationCode("");
    setVerificationPending(false);
    if (mobileForApi.length !== 10) {
      toast({ title: t("Error"), description: t("Mobile number must be 10 digits"), variant: "destructive" });
      return;
    }
    if (!/^\d{6}$/.test(pin)) {
      toast({ title: t("Error"), description: t("PIN must be exactly 6 digits"), variant: "destructive" });
      return;
    }

    loginMutation.mutate(
      { data: { mobile: mobileForApi, pin } },
      {
        onSuccess: finishLogin,
        onError: handleLoginError,
      }
    );
  };

  const requestPinRecovery = (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError("");
    if (!/^\d{10}$/.test(mobileForApi)) {
      setRecoveryError(t("Enter the 10-digit mobile number for your account."));
      return;
    }
    const normalizedEmail = recoveryEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setRecoveryError(t("Enter a valid email address."));
      return;
    }
    requestPinRecoveryMutation.mutate({
      data: { mobile: mobileForApi, email: normalizedEmail },
    }, {
      onSuccess: result => {
        setRecoveryEmail(normalizedEmail);
        setRecoveryCode("");
        setRecoveryCodeSent(true);
        setRecoveryError("");
        toast({ title: t("Check your email"), description: result.message });
      },
      onError: error => setRecoveryError(registrationErrorMessage(
        error,
        t("Could not request a recovery code. Please try again later."),
      )),
    });
  };

  const completePinRecovery = (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError("");
    if (!/^\d{6}$/.test(recoveryCode)) {
      setRecoveryError(t("Enter the 6-digit recovery code."));
      return;
    }
    if (!/^\d{6}$/.test(recoveryNewPin)) {
      setRecoveryError(t("Your new PIN must be exactly 6 digits."));
      return;
    }
    if (recoveryNewPin !== recoveryConfirmPin) {
      setRecoveryError(t("The new PINs do not match."));
      return;
    }
    completePinRecoveryMutation.mutate({
      data: {
        mobile: mobileForApi,
        verificationCode: recoveryCode,
        newPin: recoveryNewPin,
      },
    }, {
        onSuccess: result => {
        setPinRecoveryOpen(false);
        setRecoveryCodeSent(false);
        setRecoveryCode("");
        setRecoveryNewPin("");
        setRecoveryConfirmPin("");
        setPin("");
          enterStorePicker(result.user);
          toast({ title: t("PIN reset") });
      },
      onError: error => setRecoveryError(registrationErrorMessage(
        error,
        t("Could not reset the PIN. Check the recovery code and try again."),
      )),
    });
  };

  const confirmNewAccount = () => {
    registerMutation.mutate(
      {
        data: {
          mobile: mobileForApi,
          pin,
          ...(email.trim() ? { email: email.trim().toLowerCase() } : {}),
        },
      },
      {
        onSuccess: result => finishRegistration(result, false),
        onError: error => toast({
          title: t("Account creation failed"),
          description: registrationErrorMessage(error, t("Please check your details and try again.")),
          variant: "destructive",
        }),
      },
    );
  };

  const verifyRegistrationCode = () => {
    if (verificationCode.length !== 6) {
      toast({ title: t("Enter the 6-digit code"), variant: "destructive" });
      return;
    }
    registerMutation.mutate(
      {
        data: {
          mobile: mobileForApi,
          pin,
          email: email.trim().toLowerCase(),
          verificationCode,
        },
      },
      {
        onSuccess: result => finishRegistration(result, true),
        onError: error => toast({
          title: t("Code not accepted"),
          description: registrationErrorMessage(
            error,
            t("The code may be incorrect or expired. Request a new code or continue without email verification."),
          ),
          variant: "destructive",
        }),
      },
    );
  };

  const resendRegistrationCode = () => {
    resendRegistrationCodeMutation.mutate(
      { data: { mobile: mobileForApi, email: email.trim().toLowerCase() } },
      {
        onSuccess: () => {
          setVerificationCode("");
          toast({
            title: t("New code sent"),
            description: t("A replacement verification code was sent to {email}.", { email: email.trim() }),
          });
        },
        onError: error => toast({
          title: t("Could not send a new code"),
          description: registrationErrorMessage(
            error,
            t("Please try again later. You can still continue without email verification."),
          ),
          variant: "destructive",
        }),
      },
    );
  };

  const continueWithoutEmail = () => {
    registerMutation.mutate(
      { data: { mobile: mobileForApi, pin } },
      {
        onSuccess: result => finishRegistration(result, false),
        onError: () => toast({
          title: t("Account creation failed"),
          description: t("Please try again."),
          variant: "destructive",
        }),
      },
    );
  };

  const submitLegacyPinUpgrade = (e: React.FormEvent) => {
    e.preventDefault();
    setUpgradeError("");
    if (!/^\d{10}$/.test(mobileForApi)) {
      setUpgradeError(t("Mobile number must be 10 digits"));
      return;
    }
    if (!/^\d{4}$/.test(legacyPin)) {
      setUpgradeError(t("Enter the old 4-digit PIN once to upgrade this account."));
      return;
    }
    if (!/^\d{6}$/.test(newPin)) {
      setUpgradeError(t("Your new PIN must be exactly 6 digits."));
      return;
    }
    if (newPin !== confirmNewPin) {
      setUpgradeError(t("The new PINs do not match."));
      return;
    }
    upgradeLegacyPinMutation.mutate({
      data: { mobile: mobileForApi, oldPin: legacyPin, newPin },
    }, {
      onSuccess: result => {
        if (!result.user) {
          setUpgradeError(t("Could not upgrade the PIN. Please try again."));
          return;
        }
        setPinUpgradeOpen(false);
        setLegacyPin(""); setNewPin(""); setConfirmNewPin("");
        setUpgradeError("");
        enterStorePicker(result.user);
      },
      onError: error => {
        const message = registrationErrorMessage(
          error,
          t("Could not upgrade the PIN. Check the mobile number and old PIN, then try again."),
        );
        if (message === "Could not verify the old PIN. Check the number and try again.") {
          setUpgradeError(t("Could not verify the old PIN. Check the number and try again."));
        } else if (message === "Your new six-digit PIN was saved, but sign-in could not start. Please sign in with it.") {
          setUpgradeError(t("Your new six-digit PIN was saved, but sign-in could not start. Please sign in with it."));
        } else {
          setUpgradeError(message);
        }
      },
    });
  };

  return (
    <div className="relative min-h-[100dvh] w-full flex flex-col items-center justify-center px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[calc(5rem+env(safe-area-inset-top))] bg-background">
      <PublicLanguageBar testId="select-language-login" />
      <div className="w-full max-w-[420px]">
        <div aria-hidden="true" className="mx-auto mb-9 flex size-12 rotate-3 items-center justify-center border-2 border-primary font-serif text-[32px] italic leading-none">C</div>
        <h1 className="text-[42px] sm:text-[50px] font-serif mb-2 text-center">{t("Welcome back.")}</h1>
        <p className="text-center text-muted-foreground mb-10 text-[15px]">{t("Enter your details to open your cash book.")}</p>

        {!pinRecoveryOpen && !pinUpgradeOpen && <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="mobile" className="font-sans text-xs uppercase tracking-wider">{t("Mobile Number")}</Label>
            <Input
              id="mobile"
              data-testid="input-mobile"
              type="tel"
              inputMode="numeric"
              autoComplete="tel"
              placeholder={t("10 digit number")}
              maxLength={18}
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, "").slice(0, 12))}
              className="numeric text-lg rounded-none border-b-2 border-t-0 border-l-0 border-r-0 border-primary bg-transparent focus-visible:ring-0 px-0 h-12"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pin" className="font-sans text-xs uppercase tracking-wider">{t("6-Digit PIN")}</Label>
            <Input
              id="pin"
              data-testid="input-pin"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              placeholder="••••••"
              value={pin}
              maxLength={6}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="numeric text-lg rounded-none border-b-2 border-t-0 border-l-0 border-r-0 border-primary bg-transparent focus-visible:ring-0 px-0 h-12 tracking-[1em]"
            />
          </div>

          <Button
            type="submit"
            data-testid="button-open-cashbook"
            className="w-full rounded-none h-14 text-base font-medium mt-8"
            disabled={loginMutation.isPending || registrationPending}
          >
            {loginMutation.isPending ? t("Opening...") : t("Open Cash Book")}
          </Button>
        </form>}
        {!pinRecoveryOpen && !pinUpgradeOpen && (
          <div className="mt-5 space-y-2">
            <Button type="button" variant="outline" className="h-14 w-full rounded-none text-base" data-testid="button-try-demo-mode" onClick={() => setLocation("/demo")}>
              {t("Try Demo Mode")}
            </Button>
            <p className="text-center text-xs text-muted-foreground">{t("Explore sample records without creating an account. Demo changes stay in this browser.")}</p>
          </div>
        )}

        {pinUpgradeOpen && (
          <form onSubmit={submitLegacyPinUpgrade} className="space-y-5" aria-label={t("Upgrade old PIN")}>
            <p className="text-sm text-muted-foreground">
              {t("Use your old 4-digit PIN once to set a new 6-digit PIN. The old PIN will not sign in by itself.")}
            </p>
            <div className="space-y-2">
              <Label htmlFor="upgrade-mobile" className="font-sans text-xs uppercase tracking-wider">{t("Mobile Number")}</Label>
              <Input
                id="upgrade-mobile"
                data-testid="input-upgrade-mobile"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                placeholder={t("10 digit number")}
                maxLength={18}
                value={mobile}
                onChange={event => setMobile(event.target.value.replace(/\D/g, "").slice(0, 12))}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="legacy-pin" className="font-sans text-xs uppercase tracking-wider">{t("Old 4-digit PIN (one time)")}</Label>
              <Input
                id="legacy-pin"
                data-testid="input-legacy-pin"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                maxLength={4}
                value={legacyPin}
                onChange={event => setLegacyPin(event.target.value.replace(/\D/g, "").slice(0, 4))}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="upgrade-new-pin" className="font-sans text-xs uppercase tracking-wider">{t("New 6-digit PIN")}</Label>
              <Input
                id="upgrade-new-pin"
                data-testid="input-upgrade-new-pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={newPin}
                onChange={event => setNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="upgrade-confirm-pin" className="font-sans text-xs uppercase tracking-wider">{t("Confirm new PIN")}</Label>
              <Input
                id="upgrade-confirm-pin"
                data-testid="input-upgrade-confirm-pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={confirmNewPin}
                onChange={event => setConfirmNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                required
              />
            </div>
            {upgradeError && <p role="alert" className="text-sm text-destructive">{upgradeError}</p>}
            <Button type="submit" className="w-full rounded-none h-14 text-base" disabled={upgradeLegacyPinMutation.isPending}>
              {upgradeLegacyPinMutation.isPending ? t("Updating PIN…") : t("Set 6-digit PIN and open Cash Book")}
            </Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => {
              setPinUpgradeOpen(false); setLegacyPin(""); setNewPin(""); setConfirmNewPin(""); setUpgradeError("");
            }}>
              {t("Back to sign in")}
            </Button>
          </form>
        )}

        {pinRecoveryOpen && (
          <section className="space-y-5" aria-label={t("Recover forgotten PIN")}>
            <div className="space-y-2">
              <Label htmlFor="recovery-mobile" className="font-sans text-xs uppercase tracking-wider">{t("Account mobile number")}</Label>
              <Input
                id="recovery-mobile"
                data-testid="input-recovery-mobile"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                placeholder={t("10 digit number")}
                maxLength={18}
                value={mobile}
                onChange={event => setMobile(event.target.value.replace(/\D/g, "").slice(0, 12))}
                required
              />
            </div>
            {!recoveryCodeSent ? (
              <form onSubmit={requestPinRecovery} className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="recovery-email" className="font-sans text-xs uppercase tracking-wider">{t("Verified account email")}</Label>
                  <Input
                    id="recovery-email"
                    data-testid="input-recovery-email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    value={recoveryEmail}
                    onChange={event => setRecoveryEmail(event.target.value)}
                    required
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("A code is sent only to an email already verified on your account. If you use a linked email or Google sign-in, you can also reset your PIN in Settings.")}
                </p>
                {recoveryError && <p role="alert" className="text-sm text-destructive">{recoveryError}</p>}
                <Button type="submit" className="w-full rounded-none h-14 text-base" disabled={requestPinRecoveryMutation.isPending}>
                  {requestPinRecoveryMutation.isPending ? t("Sending…") : t("Send recovery code")}
                </Button>
              </form>
            ) : (
              <form onSubmit={completePinRecovery} className="space-y-5">
                <p className="text-sm text-muted-foreground">
                  {t("If the details match a verified account, a recovery code has been sent to {email}.", { email: recoveryEmail })}
                </p>
                <div className="space-y-2">
                  <Label htmlFor="recovery-code" className="font-sans text-xs uppercase tracking-wider">{t("6-digit recovery code")}</Label>
                  <Input
                    id="recovery-code"
                    data-testid="input-recovery-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={recoveryCode}
                    onChange={event => setRecoveryCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="recovery-new-pin" className="font-sans text-xs uppercase tracking-wider">{t("New 6-digit PIN")}</Label>
                  <Input
                    id="recovery-new-pin"
                    data-testid="input-recovery-new-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={6}
                    value={recoveryNewPin}
                    onChange={event => setRecoveryNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="recovery-confirm-pin" className="font-sans text-xs uppercase tracking-wider">{t("Confirm new PIN")}</Label>
                  <Input
                    id="recovery-confirm-pin"
                    data-testid="input-recovery-confirm-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={6}
                    value={recoveryConfirmPin}
                    onChange={event => setRecoveryConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    required
                  />
                </div>
                {recoveryError && <p role="alert" className="text-sm text-destructive">{recoveryError}</p>}
                <Button type="submit" className="w-full rounded-none h-14 text-base" disabled={completePinRecoveryMutation.isPending}>
                  {completePinRecoveryMutation.isPending ? t("Resetting…") : t("Reset PIN")}
                </Button>
                <Button type="button" variant="outline" className="w-full" disabled={requestPinRecoveryMutation.isPending} onClick={() => { setRecoveryCodeSent(false); setRecoveryCode(""); setRecoveryError(""); }}>
                  {t("Request another code")}
                </Button>
              </form>
            )}
            <Button type="button" variant="ghost" className="w-full" onClick={() => { setPinRecoveryOpen(false); setRecoveryCodeSent(false); setRecoveryError(""); }}>
              {t("Back to sign in")}
            </Button>
          </section>
        )}

        {!pinRecoveryOpen && !pinUpgradeOpen && (
          <>
            <button
              type="button"
              className="mt-5 w-full text-center text-xs text-muted-foreground underline underline-offset-4"
              onClick={() => { setPinRecoveryOpen(true); setRecoveryError(""); }}
            >
              {t("Forgot your PIN?")}
            </button>
            <button
              type="button"
              className="w-full text-center text-xs text-muted-foreground underline underline-offset-4"
              onClick={() => { setPinUpgradeOpen(true); setUpgradeError(""); }}
            >
              {t("I have an old 4-digit PIN")}
            </button>
            <div className="my-7 flex items-center gap-3 text-[11px] uppercase tracking-wider text-muted-foreground">
              <span className="h-px flex-1 bg-border" /><span>{t("or")}</span><span className="h-px flex-1 bg-border" />
            </div>
            <Button type="button" variant="outline" className="w-full rounded-none h-14 text-base" onClick={() => setLocation("/sign-in")}>
              {t("Continue with email or Google")}
            </Button>
            <p className="text-center font-sans text-[11px] text-muted-foreground mt-4">
              {t("An already-linked identity opens its cash book. From Settings, reset a forgotten PIN with that identity.")}
            </p>
            <p className="text-center font-sans text-[11px] text-muted-foreground mt-4">
              {t("A new phone number can create an account after you confirm it.")}
            </p>
          </>
        )}
        {pinRecoveryOpen && (
          <Button type="button" variant="outline" className="mt-4 w-full rounded-none h-14 text-base" onClick={() => setLocation("/sign-in")}>
            {t("Continue with email or Google")}
          </Button>
        )}
      </div>
      <AlertDialog
        open={confirmCreate}
        onOpenChange={open => {
          if (loginMutation.isPending || registrationPending) return;
          setConfirmCreate(open);
          if (!open) {
            setVerificationPending(false);
            setVerificationCode("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {verificationPending ? t("Verify your email") : t("Create a new account?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {verificationPending
                ? t("Enter the 6-digit code sent to {email}. Your account will be created after the code is confirmed.", { email: email.trim() })
                : t("No account was found for {mobile}. Create a new Cash Chatter account for this number? Check the number carefully before continuing.", { mobile: mobileForApi })}
            </AlertDialogDescription>
          </AlertDialogHeader>
    {!verificationPending && (
            <div className="space-y-2">
              <Label htmlFor="signup-email" className="font-sans text-xs uppercase tracking-wider">
                {t("Email")} <span className="normal-case text-muted-foreground">{t("(optional)")}</span>
              </Label>
              <Input
                id="signup-email"
                data-testid="input-signup-email"
                type="email"
                autoComplete="email"
                maxLength={254}
                placeholder={t("you@example.com")}
                value={email}
                onChange={(e) => setEmail(e.target.value.slice(0, 254))}
                className="text-base rounded-none border-b-2 border-t-0 border-l-0 border-r-0 border-primary bg-transparent focus-visible:ring-0 px-0 h-12"
              />
              <p className="text-xs text-muted-foreground">
                {t("We’ll send a verification code if you provide an email. You can leave it blank.")}
              </p>
            </div>
          )}
          {verificationPending && (
            <div className="space-y-2">
              <Label htmlFor="registration-code" className="font-sans text-xs uppercase tracking-wider">{t("Email verification code")}</Label>
              <Input
                id="registration-code"
                data-testid="input-registration-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={verificationCode}
                onChange={e => setVerificationCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="numeric tracking-[0.5em] text-lg"
              />
              <p className="text-xs text-muted-foreground">
                {t("If your code expires or doesn’t arrive, request another one. Codes can be sent once per minute, up to 3 per hour.")}
              </p>
              <Button
                type="button"
                variant="outline"
                data-testid="button-resend-registration-code"
                disabled={registrationPending}
                onClick={resendRegistrationCode}
              >
                {resendRegistrationCodeMutation.isPending ? t("Sending…") : t("Send a new code")}
              </Button>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loginMutation.isPending || registrationPending}>
              {verificationPending ? t("Cancel") : t("Go back")}
            </AlertDialogCancel>
            {verificationPending && (
              <Button
                type="button"
                variant="outline"
                data-testid="button-continue-without-email"
                disabled={registrationPending}
                onClick={continueWithoutEmail}
              >
                {t("Continue without email")}
              </Button>
            )}
            <Button
              type="button"
              data-testid={verificationPending ? "button-verify-email-code" : "button-confirm-account-creation"}
              disabled={registrationPending}
              onClick={verificationPending ? verifyRegistrationCode : confirmNewAccount}
            >
              {registrationPending
                ? (verificationPending ? t("Verifying…") : t("Creating…"))
                : (verificationPending ? t("Verify and create account") : t("Create account"))}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
