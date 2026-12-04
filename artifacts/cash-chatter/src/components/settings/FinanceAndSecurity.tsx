import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Landmark, Monitor, Smartphone, LogOut } from "lucide-react";
import { useLocation } from "wouter";
import { useSupabaseAuth } from "@/lib/supabase-auth";
import {
  getListAuthSessionsQueryKey,
  getListStoresQueryKey,
  useChangePin,
  useListAuthSessions,
  useRevokeAuthSession,
  useResetPinWithLinkedIdentity,
  useUpdateLedgerSettings,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";

type Props = {
  userId: number;
  storeId: number;
  storeName?: string;
  openingBalance?: number;
};

export function FinanceAndSecurity({ userId, storeId, storeName, openingBalance }: Props) {
  const { t, dateTime } = useI18n();
  const client = useQueryClient();
  const { isSignedIn, signOut, getAccessToken } = useSupabaseAuth();
  const [, setLocation] = useLocation();
  const [balance, setBalance] = useState("0");
  const [balanceError, setBalanceError] = useState("");
  const [balanceMessage, setBalanceMessage] = useState("");
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [pinMessage, setPinMessage] = useState("");
  const [identityResetPin, setIdentityResetPin] = useState("");
  const [identityConfirmPin, setIdentityConfirmPin] = useState("");
  const [identityResetError, setIdentityResetError] = useState("");
  const updateBalance = useUpdateLedgerSettings();
  const changePin = useChangePin();
  const resetWithIdentity = useResetPinWithLinkedIdentity();
  const sessions = useListAuthSessions({
    query: {
      queryKey: [...getListAuthSessionsQueryKey(), userId],
      retry: false,
      refetchInterval: 30_000,
      refetchOnWindowFocus: true,
    },
  });
  const revokeSession = useRevokeAuthSession();

  useEffect(() => {
    setBalance(String(openingBalance ?? 0));
    setBalanceError("");
    setBalanceMessage("");
  }, [storeId, openingBalance]);

  function saveBalance(event: FormEvent) {
    event.preventDefault();
    const value = Number(balance);
    if (!balance.trim() || !Number.isFinite(value) || Math.abs(value) > 999999999999) {
      setBalanceError(t("Enter a valid opening balance."));
      return;
    }
    setBalanceError("");
    updateBalance.mutate({ storeId, data: { openingBalance: value } }, {
      onSuccess: () => {
        setBalanceMessage(t("Opening balance saved. Period balances have been recalculated."));
        client.invalidateQueries({ queryKey: getListStoresQueryKey() });
        client.invalidateQueries({ predicate: query => String(query.queryKey[0]).includes("/ledger/") });
      },
      onError: () => setBalanceError(t("Could not save the opening balance.")),
    });
  }

  function savePin(event: FormEvent) {
    event.preventDefault();
    setPinMessage("");
    if (!/^\d{6}$/.test(currentPin) || !/^\d{6}$/.test(newPin)) {
      setPinError(t("Enter your current and new six-digit PINs."));
      return;
    }
    if (newPin !== confirmPin) {
      setPinError(t("The new PINs do not match."));
      return;
    }
    if (currentPin === newPin) {
      setPinError(t("Choose a new PIN different from your current one."));
      return;
    }
    setPinError("");
    changePin.mutate({ data: { currentPin, newPin } }, {
      onSuccess: () => {
        setCurrentPin("");
        setNewPin("");
        setConfirmPin("");
        setPinMessage(t("PIN changed. Other devices have been signed out; this device stays signed in."));
        client.invalidateQueries({ queryKey: getListAuthSessionsQueryKey() });
      },
      onError: () => setPinError(t("Could not update your PIN. Check your current PIN and try again.")),
    });
  }

  async function resetWithLinkedIdentity(event: FormEvent) {
    event.preventDefault();
    setIdentityResetError("");
    if (!/^\d{6}$/.test(identityResetPin)) {
      setIdentityResetError(t("Your new PIN must be exactly 6 digits."));
      return;
    }
    if (identityResetPin !== identityConfirmPin) {
      setIdentityResetError(t("The new PINs do not match."));
      return;
    }
    const token = await getAccessToken();
    resetWithIdentity.mutate({
      data: { newPin: identityResetPin },
      ...(token ? { request: { headers: { Authorization: `Bearer ${token}` } } } : {}),
    } as Parameters<typeof resetWithIdentity.mutate>[0], {
      onSuccess: () => {
        client.clear();
        void signOut().catch(() => undefined).finally(() => setLocation("/login"));
      },
      onError: () => setIdentityResetError(
        "Could not reset the PIN with this identity. Use the verified-email recovery option on the sign-in page.",
      ),
    });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="border border-border bg-card p-5 sm:p-7">
        <div className="mb-2 flex items-center gap-3"><Landmark size={19} className="text-profit" /><h2 className="text-xl font-semibold">{t("Opening balance")}</h2></div>
        <p className="mb-5 text-sm text-muted-foreground">{t("Set the balance for {store} immediately before its first recorded entry. Existing entries and their Total amounts do not change.", { store: storeName ?? t("this store") })}</p>
        <form onSubmit={saveBalance} className="space-y-3">
          <label htmlFor="opening-balance" className="block text-xs font-semibold uppercase tracking-wider">{t("Opening cash / bank balance (₹)")}</label>
          <Input id="opening-balance" data-testid="input-opening-balance" type="number" step="0.01" value={balance} onChange={event => setBalance(event.target.value)} disabled={!storeId} required className="numeric" />
          {balanceError && <p role="alert" className="text-sm text-destructive">{balanceError}</p>}
          {balanceMessage && <p role="status" className="text-sm text-profit">{balanceMessage}</p>}
          <Button type="submit" disabled={!storeId || updateBalance.isPending} className="w-full">{updateBalance.isPending ? t("Saving…") : t("Save opening balance")}</Button>
        </form>
      </section>
      <section className="border border-border bg-card p-5 sm:p-7">
        <div className="mb-2 flex items-center gap-3"><KeyRound size={19} className="text-profit" /><h2 className="text-xl font-semibold">{t("PIN & security")}</h2></div>
        <p className="mb-5 text-sm text-muted-foreground">{t("Change your PIN by confirming the current PIN. If you forgot it, use verified-email recovery from the sign-in page or the linked-identity option below.")}</p>
        <form onSubmit={savePin} className="space-y-4">
          <div><label htmlFor="current-pin" className="mb-1 block text-xs font-semibold">{t("Current 6-digit PIN")}</label><Input id="current-pin" data-testid="input-current-pin" type="password" inputMode="numeric" autoComplete="current-password" maxLength={6} minLength={6} pattern="[0-9]{6}" value={currentPin} onChange={event => setCurrentPin(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></div>
          <div><label htmlFor="new-pin" className="mb-1 block text-xs font-semibold">{t("New 6-digit PIN")}</label><Input id="new-pin" data-testid="input-new-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} minLength={6} pattern="[0-9]{6}" value={newPin} onChange={event => setNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></div>
          <div><label htmlFor="confirm-pin" className="mb-1 block text-xs font-semibold">{t("Confirm new PIN")}</label><Input id="confirm-pin" data-testid="input-confirm-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} minLength={6} pattern="[0-9]{6}" value={confirmPin} onChange={event => setConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></div>
          {pinError && <p role="alert" className="text-sm text-destructive">{pinError}</p>}
          {pinMessage && <p role="status" className="text-sm text-profit">{pinMessage}</p>}
          <Button type="submit" disabled={changePin.isPending} className="w-full">{changePin.isPending ? t("Saving…") : t("Change PIN")}</Button>
        </form>
        {isSignedIn && (
          <form onSubmit={resetWithLinkedIdentity} className="mt-6 space-y-4 border-t border-border pt-5">
            <div>
              <h3 className="font-medium">{t("Forgot your current PIN?")}</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Reset it using the email or Google identity linked to this cash book. All devices will be signed out.")}
              </p>
            </div>
            <div><label htmlFor="linked-reset-pin" className="mb-1 block text-xs font-semibold">{t("New 6-digit PIN")}</label><Input id="linked-reset-pin" data-testid="input-linked-reset-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} minLength={6} pattern="[0-9]{6}" value={identityResetPin} onChange={event => setIdentityResetPin(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></div>
            <div><label htmlFor="linked-reset-confirm-pin" className="mb-1 block text-xs font-semibold">{t("Confirm new PIN")}</label><Input id="linked-reset-confirm-pin" data-testid="input-linked-reset-confirm-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} minLength={6} pattern="[0-9]{6}" value={identityConfirmPin} onChange={event => setIdentityConfirmPin(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></div>
            {identityResetError && <p role="alert" className="text-sm text-destructive">{identityResetError}</p>}
            <Button type="submit" disabled={resetWithIdentity.isPending} className="w-full">
              {resetWithIdentity.isPending ? t("Resetting…") : t("Reset with linked identity")}
            </Button>
          </form>
        )}
      </section>
      <section className="border border-border bg-card p-5 sm:p-7 lg:col-span-2">
        <div className="mb-2 flex items-center gap-3"><Monitor size={19} className="text-profit" /><h2 className="text-xl font-semibold">{t("Signed-in devices")}</h2></div>
        <p className="mb-5 text-sm text-muted-foreground">{t("Review devices with access to your cash book. Signing out a device will not affect this one or your other sessions.")}</p>
        {sessions.isLoading ? <div className="h-20 bg-secondary animate-pulse" aria-label={t("Loading signed-in devices")} /> : sessions.isError ? (
          <p className="text-sm text-destructive" role="alert">{t("Could not load signed-in devices.")} <button type="button" className="underline" onClick={() => sessions.refetch()}>{t("Retry")}</button></p>
        ) : sessions.data?.length ? (
          <ul className="divide-y divide-border">
            {sessions.data.map(device => {
              const Icon = /Android|iOS/i.test(device.deviceName) ? Smartphone : Monitor;
              return <li key={device.deviceId} data-testid={`session-device-${device.deviceId}`} className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
                <div className="flex min-w-0 items-start gap-3">
                  <Icon size={18} className="mt-1 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="font-medium">{device.deviceName}{device.isCurrent && <span className="ml-2 text-xs font-normal text-profit">{t("(this device)")}</span>}</p>
                    <p className="text-xs text-muted-foreground">
                      {device.lastSeenAt ? t("Last active {date}", { date: dateTime(device.lastSeenAt) }) : t("Activity time unavailable")}
                    </p>
                    {device.createdAt && <p className="text-xs text-muted-foreground">{t("Signed in {date}", { date: dateTime(device.createdAt) })}</p>}
                  </div>
                </div>
                {device.isCurrent ? <span className="text-xs text-muted-foreground">{t("Currently in use")}</span> : <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid={`button-sign-out-device-${device.deviceId}`}
                  disabled={revokeSession.isPending}
                  onClick={() => {
                    revokeSession.mutate({ deviceId: device.deviceId }, {
                      onSuccess: () => {
                        client.invalidateQueries({ queryKey: getListAuthSessionsQueryKey() });
                      },
                    });
                  }}
                  className="text-destructive"
                ><LogOut size={15} />{revokeSession.isPending && revokeSession.variables?.deviceId === device.deviceId ? t("Signing out…") : t("Sign out")}</Button>}
              </li>;
            })}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t("No signed-in devices found.")}</p>}
        {revokeSession.isError && <p role="alert" className="mt-4 text-sm text-destructive">{t("Could not sign out that device. Refresh the list and try again.")}</p>}
      </section>
    </div>
  );
}