import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link2, Mail, ShieldCheck, Unlink } from "lucide-react";
import {
  getGetAccountEmailQueryKey,
  getListLinkedIdentitiesQueryKey,
  useListLinkedIdentities,
  useRemoveLinkedIdentity,
  useRemoveAccountEmail,
  useGetAccountEmail,
  useRequestAccountEmailChange,
  useVerifyAccountEmailChange,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { tr, useI18n } from "@/i18n";

function getErrorText(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = (error as { data?: { error?: unknown } }).data;
    if (typeof data?.error === "string") return tr(data.error);
  }
  return fallback;
}

export function AccountEmailSettings() {
  const { t } = useI18n();
  const client = useQueryClient();
  const accountEmail = useGetAccountEmail({
    query: { retry: false, queryKey: getGetAccountEmailQueryKey() },
  });
  const linkedIdentities = useListLinkedIdentities({
    query: {
      queryKey: getListLinkedIdentitiesQueryKey(),
      retry: false,
      refetchOnWindowFocus: true,
    },
  });
  const requestCode = useRequestAccountEmailChange();
  const verifyCode = useVerifyAccountEmailChange();
  const removeEmail = useRemoveAccountEmail();
  const removeLinkedIdentity = useRemoveLinkedIdentity();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [awaitingCode, setAwaitingCode] = useState(false);
  const [initializedEmailState, setInitializedEmailState] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [linkedStatus, setLinkedStatus] = useState("");
  const [linkedError, setLinkedError] = useState("");
  const hasVerifiedAccountEmail = Boolean(
    accountEmail.data?.email && accountEmail.data.emailVerifiedAt,
  );
  const hasVerifiedLinkedRecovery = Boolean(
    linkedIdentities.data?.some((identity) =>
      identity.status === "linked" && (identity.emailVerified || identity.googleVerified),
    ),
  );

  useEffect(() => {
    if (!accountEmail.data) return;
    if (!initializedEmailState) {
      setEmail(accountEmail.data.pendingEmail ?? accountEmail.data.email ?? "");
      setAwaitingCode(accountEmail.data.pendingEmail !== null);
      setInitializedEmailState(true);
    } else if (!awaitingCode) {
      setEmail(accountEmail.data.email ?? "");
    }
  }, [accountEmail.data, awaitingCode, initializedEmailState]);

  function sendCode() {
    const normalizedEmail = email.trim().toLowerCase();
    setError("");
    setStatus("");
    requestCode.mutate(
      { data: { email: normalizedEmail } },
      {
        onSuccess: () => {
          setEmail(normalizedEmail);
          setCode("");
          setAwaitingCode(true);
          setStatus(t("A verification code was sent to {email}.", { email: normalizedEmail }));
        },
        onError: (error) =>
          setError(getErrorText(error, t("Could not send a verification code."))),
      },
    );
  }

  function confirmCode(event: FormEvent) {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    setError("");
    setStatus("");
    verifyCode.mutate(
      { data: { email: normalizedEmail, verificationCode: code } },
      {
        onSuccess: (result) => {
          setEmail(result.email);
          setCode("");
          setAwaitingCode(false);
          client.setQueryData(getGetAccountEmailQueryKey(), {
            email: result.email,
            emailVerifiedAt: result.emailVerifiedAt,
            pendingEmail: null,
          });
          client.invalidateQueries({ queryKey: getGetAccountEmailQueryKey() });
          if (result.noticeStatus === "failed") {
            setStatus(
              t("Email updated, but we could not confirm that the security notice reached your previous email address."),
            );
          } else if (result.noticeStatus === "sent") {
            setStatus(
              t("Email updated. A security notice was sent to your previous email address."),
            );
          } else {
            setStatus(t("Email updated and verified."));
          }
        },
        onError: (error) =>
          setError(getErrorText(error, t("Could not verify this email address."))),
      },
    );
  }

  function removeAccountEmail() {
    setError("");
    setStatus("");
    removeEmail.mutate(undefined, {
      onSuccess: (result) => {
        setEmail("");
        setCode("");
        setAwaitingCode(false);
        client.setQueryData(getGetAccountEmailQueryKey(), result);
        client.invalidateQueries({ queryKey: getGetAccountEmailQueryKey() });
        setStatus(t("Account email removed."));
      },
      onError: (error) => {
        setError(getErrorText(error, t("Could not remove the account email.")));
      },
    });
  }

  function removeCashChatterLink(identityId: number) {
    setLinkedError("");
    setLinkedStatus("");
    removeLinkedIdentity.mutate({ identityId }, {
      onSuccess: () => {
        client.invalidateQueries({ queryKey: getListLinkedIdentitiesQueryKey() });
        setLinkedStatus(t("Linked sign-in removed. Your cash book and records are unchanged."));
      },
      onError: (error) => setLinkedError(
        getErrorText(error, t("Could not remove this linked sign-in.")),
      ),
    });
  }

  if (accountEmail.isLoading) {
    return (
      <section
        className="border border-border bg-card p-5 sm:p-7"
        aria-busy="true"
      >
        <div className="h-6 w-48 animate-pulse bg-secondary" />
        <div className="mt-4 h-12 animate-pulse bg-secondary" />
      </section>
    );
  }

  return (
    <section className="border border-border bg-card p-5 sm:p-7">
      <div className="mb-2 flex items-center gap-3">
        <Mail size={19} className="text-profit" />
        <h2 className="text-xl font-semibold">{t("Account email")}</h2>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {t("Add or change your email address. Changes take effect only after you verify the code sent to the new address.")}
      </p>

      {accountEmail.isError ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-destructive">
            {t("Could not load your account email.")}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => accountEmail.refetch()}
          >
            {t("Retry")}
          </Button>
        </div>
      ) : (
        <>
          <div
            className="mb-5 flex items-center gap-2 text-sm"
            data-testid="text-account-email-state"
          >
            <ShieldCheck
              size={16}
              className={
                accountEmail.data?.emailVerifiedAt
                  ? "text-profit"
                  : "text-muted-foreground"
              }
            />
            {accountEmail.data?.email ? (
              <span>
                {accountEmail.data.email} ·{" "}
                {accountEmail.data.emailVerifiedAt
                  ? "verified"
                  : t("not verified")}
              </span>
            ) : (
              <span className="text-muted-foreground">
                {t("No email address is saved for your account.")}
              </span>
            )}
          </div>

          {!awaitingCode ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                sendCode();
              }}
              className="space-y-3"
            >
              <div>
                <label
                  htmlFor="account-email"
                  className="mb-1 block text-xs font-semibold uppercase tracking-wider"
                >
                  {t("New email address")}
                </label>
                <Input
                  id="account-email"
                  data-testid="input-account-email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  required
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value.slice(0, 254));
                    setStatus("");
                    setError("");
                  }}
                />
              </div>
              <Button
                type="submit"
                className="w-full"
                disabled={requestCode.isPending}
              >
                {requestCode.isPending
                  ? t("Sending code…")
                  : t("Send verification code")}
              </Button>
            </form>
          ) : (
            <form onSubmit={confirmCode} className="space-y-3">
              <div>
                <label
                  htmlFor="account-email-code"
                  className="mb-1 block text-xs font-semibold uppercase tracking-wider"
                >
                  {t("6-digit verification code")}
                </label>
                <Input
                  id="account-email-code"
                  data-testid="input-account-email-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  type="submit"
                  className="w-full"
                  disabled={verifyCode.isPending || code.length !== 6}
                >
                  {verifyCode.isPending
                    ? t("Verifying…")
                    : t("Verify and update email")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={requestCode.isPending}
                  onClick={sendCode}
                >
                  {requestCode.isPending ? t("Sending…") : t("Resend code")}
                </Button>
              </div>
              <button
                type="button"
                className="text-sm text-muted-foreground underline"
                onClick={() => {
                  setAwaitingCode(false);
                  setCode("");
                  setStatus("");
                  setError("");
                }}
              >
                {t("Change email address")}
              </button>
            </form>
          )}
        </>
      )}

      {(accountEmail.data?.email || accountEmail.data?.pendingEmail) && (
        <Button
          type="button"
          variant="outline"
          className="mt-4"
          disabled={removeEmail.isPending || (
            hasVerifiedAccountEmail && (linkedIdentities.isLoading || !hasVerifiedLinkedRecovery)
          )}
          onClick={removeAccountEmail}
          data-testid="button-remove-account-email"
        >
          {removeEmail.isPending ? t("Removing…") : t("Remove account email")}
        </Button>
      )}
      {hasVerifiedAccountEmail && !hasVerifiedLinkedRecovery && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="text-email-recovery-warning">
          {t("Verify another recovery method before removing this verified email.")}
        </p>
      )}

      <div className="mt-6 border-t border-border pt-5" data-testid="section-linked-sign-ins">
        <div className="mb-2 flex items-center gap-3">
          <Link2 size={18} className="text-profit" />
          <h3 className="text-lg font-semibold">{t("Linked sign-in access")}</h3>
        </div>
        <p className="mb-4 text-sm text-muted-foreground">
          {t("Review the email or Google sign-in that can open this cash book. Removing access does not delete your account or records.")}
        </p>
        {linkedIdentities.isLoading ? (
          <div className="h-16 animate-pulse bg-secondary" aria-label={t("Loading linked sign-ins")} />
        ) : linkedIdentities.isError ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">
              {t("Could not load linked sign-ins.")}
            </p>
            <Button type="button" variant="outline" onClick={() => linkedIdentities.refetch()}>
              {t("Retry")}
            </Button>
          </div>
        ) : linkedIdentities.data?.length ? (
          <ul className="divide-y divide-border">
            {linkedIdentities.data.map((identity) => {
              const hasAlternativeRecovery =
                hasVerifiedAccountEmail || linkedIdentities.data!.some((other) =>
                  other.id !== identity.id &&
                  other.status === "linked" &&
                  (other.emailVerified || other.googleVerified),
                );
              return (
                <li
                  key={identity.id}
                  data-testid={`linked-sign-in-${identity.id}`}
                  className="flex flex-wrap items-start justify-between gap-4 py-4 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 space-y-1 text-sm">
                    {identity.email ? (
                      <p data-testid={`linked-email-${identity.id}`}>
                        {t("Email")}: {identity.email} · {identity.emailVerified ? t("Verified") : t("Not verified")}
                      </p>
                    ) : (
                      <p className="text-muted-foreground">
                        {identity.status === "unavailable"
                          ? t("Email sign-in status is unavailable.")
                          : t("No linked email sign-in.")}
                      </p>
                    )}
                    {identity.googleEmail ? (
                      <p data-testid={`linked-google-${identity.id}`}>
                        {t("Google")}: {identity.googleEmail} · {identity.googleVerified ? t("Verified") : t("Not verified")}
                      </p>
                    ) : (
                      <p className="text-muted-foreground">
                        {identity.status === "unavailable"
                          ? t("Google sign-in status is unavailable.")
                          : t("No linked Google sign-in.")}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {identity.status === "linked" ? t("Connected to this cash book") : t("Could not verify sign-in details")}
                    </p>
                    {!hasAlternativeRecovery && (
                      <p className="text-xs text-muted-foreground">
                        {t("Verify another recovery method before removing the last linked sign-in.")}
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-destructive"
                    disabled={removeLinkedIdentity.isPending || !hasAlternativeRecovery}
                    onClick={() => removeCashChatterLink(identity.id)}
                    data-testid={`button-remove-linked-sign-in-${identity.id}`}
                  >
                    <Unlink size={15} />
                    {removeLinkedIdentity.isPending && removeLinkedIdentity.variables?.identityId === identity.id
                      ? t("Removing…")
                      : t("Remove Cash Chatter access")}
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground" data-testid="text-no-linked-sign-ins">
            {t("No email or Google sign-in is linked to this cash book.")}
          </p>
        )}
        {linkedStatus && (
          <p role="status" data-testid="status-linked-sign-in" className="mt-4 text-sm text-profit">
            {linkedStatus}
          </p>
        )}
        {linkedError && (
          <p role="alert" data-testid="error-linked-sign-in" className="mt-4 text-sm text-destructive">
            {linkedError}
          </p>
        )}
      </div>

      {status && (
        <p
          role="status"
          data-testid="status-account-email"
          className="mt-4 text-sm text-profit"
        >
          {status}
        </p>
      )}
      {error && (
        <p
          role="alert"
          data-testid="error-account-email"
          className="mt-4 text-sm text-destructive"
        >
          {error}
        </p>
      )}
    </section>
  );
}
