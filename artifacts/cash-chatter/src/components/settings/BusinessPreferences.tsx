import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetBusinessPreferencesQueryKey,
  getListPaymentQrOptionsQueryKey,
  useGetBusinessPreferences,
  useUpdateBusinessPreferences,
  useListPaymentQrOptions,
  useSavePaymentQrOption,
  useRemovePaymentQrOption,
} from "@workspace/api-client-react";
import { useUpload } from "@workspace/object-storage-web";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";

const imageUrl = (path: string) => path.startsWith("/objects/") ? `/api/storage${path}` : path;

export function BusinessPreferences() {
  const { t } = useI18n();
  const client = useQueryClient();
  const preferences = useGetBusinessPreferences();
  const savePreferences = useUpdateBusinessPreferences();
  const qrOptions = useListPaymentQrOptions({ query: { queryKey: getListPaymentQrOptionsQueryKey() } });
  const saveQr = useSavePaymentQrOption();
  const removeQr = useRemovePaymentQrOption();
  const upload = useUpload();
  const [kind, setKind] = useState<"upi" | "image" | "link">("upi");
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (preferences.data) setCurrency(preferences.data.currency ?? "INR");
  }, [preferences.data]);

  const refresh = () => {
    void client.invalidateQueries({ queryKey: getGetBusinessPreferencesQueryKey() });
    void client.invalidateQueries({ queryKey: getListPaymentQrOptionsQueryKey() });
  };

  const saveCurrency = (next: "INR" | "USD") => {
    setCurrency(next);
    setNotice("");
    setError("");
    savePreferences.mutate({ data: { currency: next } }, {
      onSuccess: () => { refresh(); setNotice(t("Currency preference saved.")); },
      onError: () => setError(t("Could not save the currency preference.")),
    });
  };

  const saveDestination = () => {
    setNotice("");
    setError("");
    const trimmed = value.trim();
    if (!label.trim() || !trimmed) { setError(t("Enter a name and payment destination.")); return; }
    saveQr.mutate({ data: { label: label.trim(), kind, value: trimmed } }, {
      onSuccess: () => { refresh(); setLabel(""); setValue(""); setNotice(t("Payment destination saved.")); },
      onError: () => setError(kind === "upi" ? t("Enter a valid UPI ID.") : t("Could not save this payment destination. Check the link or image and try again.")),
    });
  };

  const chooseImage = async (file?: File) => {
    if (!file) return;
    setNotice("");
    setError("");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
      setError(t("Choose a PNG, JPEG or WebP image smaller than 8 MB."));
      return;
    }
    try {
      const result = await upload.uploadFile(file);
      if (!result?.objectPath) throw new Error("Upload failed");
      setValue(result.objectPath.startsWith("/objects/") ? result.objectPath : `/objects${result.objectPath}`);
      setLabel(current => current || file.name.replace(/\.[^.]+$/, "").slice(0, 100));
    } catch {
      setError(t("Could not upload this private QR image. Try again."));
    }
  };

  return <section className="space-y-5 border border-border bg-card p-5 sm:p-7">
    <div>
      <h2 className="text-xl font-semibold">{t("Business preferences")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("Choose the currency for new entries. Existing records keep their original currency; this does not convert amounts.")}</p>
    </div>
    <label className="grid max-w-sm gap-2 text-sm font-medium">
      {t("Currency for new entries")}
      <select className="min-h-11 rounded-md border border-border bg-background px-3 text-base" value={currency}
        onChange={event => saveCurrency(event.target.value as "INR" | "USD")} disabled={savePreferences.isPending}>
        <option value="INR">₹ INR</option><option value="USD">$ USD</option>
      </select>
    </label>
    <div className="border-t border-border pt-5">
      <h3 className="font-semibold">{t("Payment QR")}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{t("Save payment destinations for optional display on bills. Cash Chatter does not process payments.")}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-medium">{t("Payment type")}
          <select className="min-h-11 rounded-md border border-border bg-background px-3 text-base" value={kind}
            onChange={event => { setKind(event.target.value as typeof kind); setValue(""); }}>
            <option value="upi">{t("UPI ID")}</option><option value="image">{t("Upload my QR image")}</option><option value="link">{t("Payment link")}</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium">{t("Name this option")}
          <Input className="min-h-11 text-base" maxLength={100} value={label} onChange={event => setLabel(event.target.value)} placeholder={t("For example, shop UPI")} />
        </label>
        {kind === "image" ? <div className="sm:col-span-2">
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-border px-4 text-sm font-semibold hover:bg-secondary">
            {upload.isUploading ? t("Uploading…") : t("Choose private QR image")}
            <input className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" disabled={upload.isUploading}
              onChange={event => { void chooseImage(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
          </label>
          {value && <div className="mt-3 flex items-center gap-3"><img src={imageUrl(value)} alt={t("Selected payment QR")} className="size-20 rounded border border-border bg-white object-contain" /><span className="text-xs text-muted-foreground">{t("Private image ready to save")}</span></div>}
        </div> : <label className="grid gap-1 text-xs font-medium sm:col-span-2">
          {kind === "upi" ? t("UPI ID") : t("HTTPS payment link")}
          <Input className="min-h-11 text-base" maxLength={2000} value={value} onChange={event => setValue(event.target.value)}
            type={kind === "link" ? "url" : "text"} placeholder={kind === "upi" ? "name@bank" : "https://"} />
        </label>}
      </div>
      <Button type="button" className="mt-3 min-h-11" disabled={saveQr.isPending || upload.isUploading || !label.trim() || !value.trim()} onClick={saveDestination}>
        {saveQr.isPending ? t("Saving…") : t("Save payment destination")}
      </Button>
      {notice && <p role="status" className="mt-3 text-sm text-profit">{notice}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      <div className="mt-5 divide-y divide-border border-y border-border">
        {qrOptions.isLoading ? <p className="py-4 text-sm text-muted-foreground">{t("Loading payment destinations…")}</p>
          : qrOptions.isError ? <p role="alert" className="py-4 text-sm text-destructive">{t("Payment destinations could not load.")}</p>
          : !qrOptions.data?.length ? <p className="py-4 text-sm text-muted-foreground">{t("No payment destinations saved yet.")}</p>
          : qrOptions.data.map(option => <div key={option.id} className="flex items-center gap-3 py-3">
            {option.kind === "image" ? <img src={imageUrl(option.value)} alt="" className="size-12 rounded border border-border bg-white object-contain" /> : null}
            <div className="min-w-0 flex-1"><p className="font-medium">{option.label}</p><p className="truncate text-xs text-muted-foreground">{t(option.kind === "upi" ? "UPI ID" : option.kind === "image" ? "Uploaded QR image" : "Payment link")} · {option.kind === "image" ? t("Private image") : option.value}</p></div>
            <Button type="button" variant="outline" className="min-h-11" disabled={removeQr.isPending} onClick={() => removeQr.mutate({ id: option.id }, {
              onSuccess: () => { refresh(); setNotice(t("Payment destination removed. Existing bills keep their saved copy.")); },
              onError: () => setError(t("Could not remove this payment destination.")),
            })}>{t("Remove")}</Button>
          </div>)}
      </div>
    </div>
  </section>;
}
