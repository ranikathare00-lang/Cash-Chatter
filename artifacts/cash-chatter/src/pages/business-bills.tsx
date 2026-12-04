import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import QRCode from "qrcode";
import { Copy, Download, ExternalLink, FileImage, FileText, ReceiptText, Share2 } from "lucide-react";
import {
  getGetMeQueryKey,
  getGetBusinessPreferencesQueryKey,
  getListStoresQueryKey,
  getListBusinessBillsQueryKey,
  getListBusinessEntriesQueryKey,
  getListPaymentQrOptionsQueryKey,
  useGetMe,
  useGetBusinessPreferences,
  useListStores,
  useListBusinessEntries,
  useListBusinessBills,
  useListPaymentQrOptions,
  useIssueBusinessBill,
  useCreateBusinessBillShare,
  useRevokeBusinessBillShare,
  useRecordBusinessPayment,
  useUpdateBusinessPreferences,
} from "@workspace/api-client-react";
import type { BusinessBill, BusinessEntry, BusinessBillShareResponse, PaymentQrOption } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DocumentLineItemsTable, LineItemsEditor } from "@/components/documents/LineItemsEditor";
import { useToast } from "@/hooks/use-toast";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";
import { useI18n } from "@/i18n";
import { captureElementCanvas, exportElementPdf } from "@/lib/html-pdf";
import {
  documentLineItemInputs,
  documentLineItemsMatch,
  makeDocumentLineItem,
  type DocumentLineItemDraft,
} from "@/lib/document-items";

type BillSnapshot = {
  currency: "INR" | "USD";
  shopName: string;
  shopAddress?: string | null;
  shopContact?: string | null;
  shopLogoPath?: string | null;
  items?: Array<{ description: string; quantity: number; unitPrice: number; lineTotal: number }>;
  number: string;
  customerName: string;
  description: string;
  date: string;
  subtotal: number;
  gstApplicable?: boolean;
  gstRate?: number | null;
  gstAmount: number;
  tip: number;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
  paymentMethod: string;
  qrKind?: "upi" | "image" | "link" | null;
  qrValue?: string | null;
  qrLabel?: string | null;
  qrDestination?: string | null;
  paymentLink?: string | null;
  thankYou: string;
  paymentNotice: string;
};

const objectUrl = (path: string) => path.startsWith("/objects/") ? `/api/storage${path}` : path;
const requestId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function BusinessBills() {
  const { t, date: formatDate, lang } = useI18n();
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const { toast } = useToast();
  const billRef = useRef<HTMLDivElement>(null);
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: getListStoresQueryKey() } });
  const preferences = useGetBusinessPreferences({ query: { enabled: !!me.data, queryKey: getGetBusinessPreferencesQueryKey() } });
  const [storeId, setStoreId] = useState(() => getSelectedStoreId() ?? 0);
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");
  const [entryId, setEntryId] = useState(0);
  const [customerName, setCustomerName] = useState("");
  const [tip, setTip] = useState("");
  const [addQr, setAddQr] = useState(false);
  const [qrOptionId, setQrOptionId] = useState(0);
  const [thankYou, setThankYou] = useState("");
  const [items, setItems] = useState<DocumentLineItemDraft[]>([makeDocumentLineItem()]);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [exporting, setExporting] = useState(false);
  const [settlingBill, setSettlingBill] = useState<BusinessBill | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [paymentMethod, setPaymentMethod] = useState<"Cash" | "UPI" | "Card" | "Bank">("Cash");
  const [paymentRequestId, setPaymentRequestId] = useState(requestId);
  const [error, setError] = useState("");
  const [savingBill, setSavingBill] = useState(false);
  const [billRequestId, setBillRequestId] = useState(requestId);
  const [includePublicQr, setIncludePublicQr] = useState(false);
  const [shareResult, setShareResult] = useState<BusinessBillShareResponse | null>(null);

  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  useEffect(() => {
    if (stores.data?.length && !stores.data.some(store => store.id === storeId)) setStoreId(stores.data[0].id);
  }, [stores.data, storeId]);
  useEffect(() => { if (storeId) setSelectedStoreId(storeId); }, [storeId]);
  useEffect(() => {
    if (!preferences.data) return;
    setCurrency(preferences.data.currency ?? "INR");
    setAddQr(preferences.data.addPaymentQr ?? false);
  }, [preferences.data]);

  const entriesParams = { storeId, currency };
  const entries = useListBusinessEntries(entriesParams, { query: { enabled: !!me.data && !!storeId, queryKey: getListBusinessEntriesQueryKey(entriesParams) } });
  const billsParams = { storeId };
  const bills = useListBusinessBills(billsParams, { query: { enabled: !!me.data && !!storeId, queryKey: getListBusinessBillsQueryKey(billsParams) } });
  const qrOptions = useListPaymentQrOptions({ query: { enabled: !!me.data, queryKey: getListPaymentQrOptionsQueryKey() } });
  const issueBill = useIssueBusinessBill();
  const createBillShare = useCreateBusinessBillShare();
  const updatePreferences = useUpdateBusinessPreferences();
  const recordPayment = useRecordBusinessPayment();
  const revokeBillShare = useRevokeBusinessBillShare();

  const issuedEntryIds = useMemo(() => new Set(bills.data?.map(bill => bill.entryId) ?? []), [bills.data]);
  const eligibleEntries = (entries.data ?? []).filter(entry => entry.type === "income" && !entry.legacy && !issuedEntryIds.has(entry.id));
  const selectedEntry = eligibleEntries.find(entry => entry.id === entryId);
  const selectedQr = qrOptions.data?.find(option => option.id === qrOptionId);
  const activeBill = bills.data?.find(bill => bill.id === settlingBill?.id) ?? settlingBill;
  const snapshot = activeBill?.snapshot as BillSnapshot | undefined;
  const selectedStore = stores.data?.find(store => store.id === storeId);
  const amountDueForQr = activeBill?.amountDueNow ?? 0;
  const lineItemsMatch = selectedEntry ? documentLineItemsMatch(items, selectedEntry.taxableValue) : false;
  const lineItemInputs = documentLineItemInputs(items);
  const qrRenderValue = snapshot
    ? snapshot.qrKind === "image" ? "" : snapshot.qrKind === "upi" && snapshot.qrDestination
      ? `upi://pay?${new URLSearchParams({
          pa: snapshot.qrDestination,
          pn: snapshot.shopName,
          ...(amountDueForQr > 0 ? { am: amountDueForQr.toFixed(2) } : {}),
          cu: "INR",
          tn: snapshot.number,
        })}`
      : snapshot.qrValue ?? ""
    : selectedQr?.kind === "upi" && selectedEntry?.currency === "INR"
      ? `upi://pay?${new URLSearchParams({
          pa: selectedQr.value,
          pn: selectedStore?.name ?? "",
          ...(selectedEntry.amountDue + Math.max(0, Number(tip) || 0) > 0
            ? { am: (selectedEntry.amountDue + Math.max(0, Number(tip) || 0)).toFixed(2) }
            : {}),
          cu: "INR",
          tn: "Bill payment",
        })}`
      : selectedQr?.kind === "link" ? selectedQr.value : "";
  const printableItems = snapshot
    ? snapshot.items?.length
      ? snapshot.items
      : [{ description: snapshot.description, quantity: 1, unitPrice: snapshot.subtotal, lineTotal: snapshot.subtotal }]
    : [];
  const money = (amount: number, code: "INR" | "USD" = currency) => new Intl.NumberFormat(lang === "en" ? "en-IN" : `${lang}-IN-u-nu-latn`, {
    style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(amount);
  const paymentQrKindLabel = (kind: PaymentQrOption["kind"]) =>
    kind === "upi" ? t("UPI ID") : kind === "image" ? t("Uploaded QR image") : t("Payment link");

  useEffect(() => {
    setItems(selectedEntry
      ? [makeDocumentLineItem(selectedEntry.description, String(selectedEntry.taxableValue))]
      : [makeDocumentLineItem()]);
  }, [selectedEntry?.id]);

  useEffect(() => {
    let current = true;
    setQrDataUrl("");
    if (!qrRenderValue) return;
    void QRCode.toDataURL(qrRenderValue, { errorCorrectionLevel: "M", margin: 2, width: 220 })
      .then(url => { if (current) setQrDataUrl(url); })
      .catch(() => { if (current) setError(t("Could not render this payment QR. The payment link is still available.")); });
    return () => { current = false; };
  }, [qrRenderValue, t]);
  const qrReady = !snapshot?.qrValue || snapshot.qrKind === "image" || !!qrDataUrl;
  useEffect(() => {
    setShareResult(null);
    setIncludePublicQr(Boolean(activeBill?.publicShare?.includePaymentQr ?? (snapshot?.qrKind && snapshot.qrValue)));
  }, [activeBill?.id]);

  const createShare = () => {
    if (!activeBill) return;
    setError("");
    createBillShare.mutate({ billId: activeBill.id, data: { includePaymentQr: includePublicQr } }, {
      onSuccess: result => {
        setShareResult(result);
        refresh();
        toast({ title: t("Read-only bill link is ready.") });
      },
      onError: () => setError(t("Could not create the public bill link. Try again.")),
    });
  };
  const revokeShare = () => {
    if (!activeBill) return;
    revokeBillShare.mutate({ billId: activeBill.id }, {
      onSuccess: () => {
        setShareResult(null);
        refresh();
        toast({ title: t("Public bill link stopped.") });
      },
      onError: () => setError(t("Could not stop sharing this bill. Try again.")),
    });
  };
  const copyBillMessage = async () => {
    if (!shareResult?.messageText) return;
    try {
      await navigator.clipboard.writeText(shareResult.messageText);
      toast({ title: t("Bill message copied.") });
    } catch {
      setError(t("Could not copy the message. Select and copy it below."));
    }
  };

  const refresh = () => {
    void client.invalidateQueries({ queryKey: getListBusinessBillsQueryKey(billsParams) });
    void client.invalidateQueries({ queryKey: getListBusinessEntriesQueryKey(entriesParams) });
    void client.invalidateQueries({ queryKey: getGetBusinessPreferencesQueryKey() });
  };

  const issue = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedEntry || !customerName.trim() || !lineItemsMatch || !lineItemInputs ||
      (addQr && (!selectedQr || (selectedQr.kind === "upi" && selectedEntry.currency !== "INR")))) return;
    setError("");
    setSavingBill(true);
    issueBill.mutate({ data: {
      entryId: selectedEntry.id,
      customerName: customerName.trim(),
      items: lineItemInputs,
      tip: tip ? Number(tip) : undefined,
      addPaymentQr: addQr,
      qrOptionId: addQr ? qrOptionId : undefined,
      thankYou: thankYou.trim() || undefined,
      requestId: billRequestId,
    } }, {
      onSuccess: bill => {
        setSettlingBill(bill);
        updatePreferences.mutate({ data: { addPaymentQr: addQr } });
        refresh();
        setEntryId(0); setCustomerName(""); setTip(""); setThankYou("");
        setItems([makeDocumentLineItem()]);
        setBillRequestId(requestId());
        toast({ title: t("Bill issued and saved.") });
        setSavingBill(false);
      },
      onError: () => { setSavingBill(false); setError(t("Could not issue the bill. Check the details and try again.")); },
    });
  };

  const settle = (event: FormEvent) => {
    event.preventDefault();
    if (!activeBill || !paymentAmount) return;
    recordPayment.mutate({ entryId: activeBill.entryId, data: {
      amount: Number(paymentAmount), date: paymentDate, paymentMethod, requestId: paymentRequestId,
    } }, {
      onSuccess: () => {
        refresh(); setSettlingBill(null); setPaymentAmount(""); setPaymentRequestId(requestId());
        toast({ title: t("Payment recorded. The bill content stays unchanged.") });
      },
      onError: () => setError(t("Could not record the payment. Check the outstanding amount and date.")),
    });
  };

  const exportBill = async (asImage: boolean) => {
    if (!billRef.current || !snapshot) return;
    setExporting(true); setError("");
    try {
      const filename = `cash-chatter-${snapshot.number}`;
      if (asImage) {
        const canvas = await captureElementCanvas(billRef.current, 2);
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not create the bill image")), "image/png"));
        const imageFile = typeof File === "undefined" ? null : new File([blob], `${filename}.png`, { type: "image/png" });
        if (imageFile && navigator.share && navigator.canShare?.({ files: [imageFile] })) {
          await navigator.share({ title: snapshot.number, text: t("Payment goes directly to the shop owner."), files: [imageFile] });
        } else {
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = `${filename}.png`;
          anchor.style.display = "none";
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        }
      } else {
        await exportElementPdf(billRef.current, `${filename}.pdf`, 1.5);
      }
    } catch (cause) {
      if ((cause as Error)?.name !== "AbortError") setError(t("Could not export this bill. Please try again."));
    } finally { setExporting(false); }
  };

  if (me.isLoading || (me.data && stores.isLoading)) return <div className="mx-auto max-w-6xl space-y-4 p-6"><div className="h-8 w-48 animate-pulse bg-secondary"/><div className="h-64 animate-pulse bg-secondary"/></div>;
  if (!me.data) return null;
  const billRows = [...(bills.data ?? [])].sort((a, b) => String((b.snapshot as BillSnapshot).date).localeCompare(String((a.snapshot as BillSnapshot).date)));

  return <div className="mx-auto max-w-6xl space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
      <div><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Cash Chatter")}</p><h1 className="mt-1 text-3xl font-bold">{t("Bills and payments")}</h1><p className="mt-1 text-sm text-muted-foreground">{t("Issue a saved bill from an income entry. Payments are recorded manually; this app does not process them.")}</p></div>
      <label className="grid min-w-48 gap-1 text-xs font-medium">{t("Shop")}
        <select className="min-h-11 rounded-md border border-border bg-card px-3 text-base" value={storeId} onChange={event => setStoreId(Number(event.target.value))}>{stores.data?.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}</select>
      </label>
    </header>

    <section className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <form onSubmit={issue} className="space-y-4 border border-border bg-card p-5 sm:p-7">
        <div className="flex items-center gap-3"><ReceiptText className="text-profit"/><div><h2 className="text-xl font-semibold">{t("Issue a bill")}</h2><p className="text-sm text-muted-foreground">{t("The bill is saved as a fixed snapshot.")}</p></div></div>
        {entries.isError || bills.isError ? <p role="alert" className="text-sm text-destructive">{t("Income entries could not load.")}</p> : null}
        <label className="grid gap-1 text-xs font-medium">{t("Income entry")}
          <select required className="min-h-11 rounded-md border border-border bg-background px-3 text-base" value={entryId} onChange={event => setEntryId(Number(event.target.value))}>
            <option value={0}>{t("Choose an entry")}</option>
            {eligibleEntries.map(entry => <option key={entry.id} value={entry.id}>{entry.date} · {entry.description} · {money(entry.totalAmount, entry.currency)}</option>)}
          </select>
        </label>
        {!eligibleEntries.length && <p className="text-sm text-muted-foreground">{t("No unbilled income entries for this currency. Add an income entry first.")}</p>}
        {selectedEntry && <p className="rounded-md bg-secondary p-3 text-sm">{t("Entry total")}: <strong>{money(selectedEntry.totalAmount, selectedEntry.currency)}</strong> · {t("Due")}: {money(selectedEntry.amountDue, selectedEntry.currency)}</p>}
        {selectedEntry && <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("Item subtotal must match the linked entry amount before GST.")}: {money(selectedEntry.taxableValue, selectedEntry.currency)}</p>
          <LineItemsEditor items={items} onChange={setItems} money={amount => money(amount, selectedEntry.currency)}/>
          {!lineItemsMatch && <p role="alert" className="text-sm text-destructive">{t("Item total must match the linked cash book entry.")}</p>}
        </div>}
        <label className="grid gap-1 text-xs font-medium">{t("Customer name")}
          <Input required maxLength={200} className="min-h-11 text-base" value={customerName} onChange={event => setCustomerName(event.target.value)} />
        </label>
        <label className="grid gap-1 text-xs font-medium">{t("Optional tip")}
          <Input type="number" min="0" max="999999" step="0.01" inputMode="decimal" className="min-h-11 text-base" value={tip} onChange={event => setTip(event.target.value)} />
        </label>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={addQr} onChange={event => {
          const next = event.target.checked; setAddQr(next);
          updatePreferences.mutate({ data: { addPaymentQr: next } }, { onSuccess: () => { void client.invalidateQueries({ queryKey: getGetBusinessPreferencesQueryKey() }); } });
        }} className="size-5 accent-primary"/>{t("Add payment QR to this bill?")}</label>
        {addQr && <label className="grid gap-1 text-xs font-medium">{t("Choose saved payment method")}
          <select required className="min-h-11 rounded-md border border-border bg-background px-3 text-base" value={qrOptionId} onChange={event => setQrOptionId(Number(event.target.value))}>
            <option value={0}>{t("Choose a payment destination")}</option>
            {qrOptions.data?.map(option => <option key={option.id} value={option.id}
              disabled={option.kind === "upi" && selectedEntry?.currency !== "INR"}>
              {option.label} · {paymentQrKindLabel(option.kind)}
            </option>)}
          </select>
          {!qrOptions.data?.length && <span className="text-xs text-muted-foreground">{t("Save a UPI ID, QR image or payment link in Settings first.")} <button type="button" className="underline" onClick={() => navigate("/settings")}>{t("Open Settings")}</button></span>}
        </label>}
        {addQr && selectedQr && <div className="flex items-center gap-3 rounded-md border border-border p-3">
          {selectedQr.kind === "image"
            ? <img src={objectUrl(selectedQr.value)} alt={t("Payment QR")} className="size-20 object-contain"/>
            : qrDataUrl
              ? <img src={qrDataUrl} alt={t("Payment QR")} className="size-20 object-contain"/>
              : <div className="size-20 animate-pulse bg-secondary"/>}
          <div className="min-w-0 text-sm"><p className="font-medium">{selectedQr.label}</p>
            {selectedQr.kind === "link" && <p className="break-all text-xs text-muted-foreground">{selectedQr.value}</p>}
            <p className="text-xs text-muted-foreground">{t("This QR is saved on the bill when you issue it.")}</p>
          </div>
        </div>}
        <label className="grid gap-1 text-xs font-medium">{t("Thank-you note")}
          <Input maxLength={500} className="min-h-11 text-base" value={thankYou} onChange={event => setThankYou(event.target.value)} placeholder={t("Thank you for your business.")}/>
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="min-h-11 w-full" disabled={savingBill || issueBill.isPending || !selectedEntry ||
          !lineItemsMatch || !lineItemInputs || (addQr && (!qrOptionId || !selectedQr || (selectedQr.kind === "upi" && selectedEntry.currency !== "INR")))}>
          {savingBill || issueBill.isPending ? t("Saving…") : t("Issue and save bill")}
        </Button>
      </form>

      <section className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">{t("Saved bills")}</h2>
          {snapshot && <div className="flex gap-2"><Button type="button" variant="outline" className="min-h-11" disabled={exporting || !qrReady} onClick={() => void exportBill(false)}><FileText size={16}/>{t("PDF")}</Button><Button type="button" variant="outline" className="min-h-11" disabled={exporting || !qrReady} onClick={() => void exportBill(true)}><FileImage size={16}/><Download size={15}/>{t("Share image")}</Button></div>}
        </div>
        {activeBill && snapshot && <div className="space-y-3 rounded-md border border-border bg-card p-4">
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" className="size-5 accent-primary" checked={includePublicQr}
              disabled={!snapshot.qrKind || !snapshot.qrValue} onChange={event => setIncludePublicQr(event.target.checked)}/>
            {t("Include the saved payment QR on the public bill")}
          </label>
          {!snapshot.qrKind && <p className="text-xs text-muted-foreground">{t("This bill has no saved payment QR. You can still share a read-only bill page.")}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11 gap-2" disabled={createBillShare.isPending} onClick={createShare}>
              <Share2 size={16}/>{createBillShare.isPending ? t("Preparing…") : activeBill.publicShare?.url || shareResult?.url ? t("Update share link") : t("Create read-only link")}
            </Button>
            {(activeBill.publicShare?.url || shareResult?.url) && <a href={shareResult?.url ?? activeBill.publicShare?.url ?? "#"} target="_blank" rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-3 text-sm font-medium underline">
              <ExternalLink size={15}/>{t("Open public bill")}
            </a>}
            {(activeBill.publicShare?.url || shareResult?.url) && <Button type="button" variant="outline" className="min-h-11"
              disabled={revokeBillShare.isPending} onClick={revokeShare}>{t("Stop sharing")}</Button>}
          </div>
          {shareResult?.messageText && <div className="space-y-2">
            <div className="flex items-center justify-between gap-2"><Label htmlFor="bill-share-message">{t("Customer message")}</Label>
              <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={() => void copyBillMessage()}><Copy size={15}/>{t("Copy message")}</Button>
            </div>
            <textarea id="bill-share-message" readOnly rows={10} value={shareResult.messageText}
              className="w-full resize-y rounded-md border border-border bg-background p-3 text-sm leading-relaxed"/>
          </div>}
        </div>}
        {bills.isLoading ? <div className="h-36 animate-pulse bg-secondary"/> : bills.isError ? <p role="alert" className="border border-destructive/30 p-4 text-sm text-destructive">{t("Saved bills could not load.")}</p>
          : !billRows.length ? <p className="border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("No bills issued for this shop yet.")}</p>
          : <div className="max-h-56 divide-y divide-border overflow-auto border border-border bg-card">{billRows.map(bill => {
            const data = bill.snapshot as BillSnapshot;
            return <button key={bill.id} type="button" onClick={() => { setSettlingBill(bill); setQrOptionId(0); }}
              className={`flex min-h-16 w-full items-center justify-between gap-3 p-3 text-left hover:bg-secondary ${settlingBill?.id === bill.id ? "bg-secondary" : ""}`}>
              <span className="min-w-0"><strong className="block">{bill.number}</strong><span className="block truncate text-sm">{data.customerName} · {data.description}</span></span>
              <span className="shrink-0 text-right text-sm"><strong>{money(Number((data as any).totalAmount ?? 0), data.currency)}</strong><span className="block text-xs text-muted-foreground">{money(bill.amountDueNow, data.currency)} {t("due")}</span></span>
            </button>;
          })}</div>}

        {activeBill && snapshot && <div ref={billRef} className="border border-[#d7dce0] bg-white p-5 text-[#17273a] shadow-sm sm:p-8">
          <div data-pdf-repeat-header="true" className="border-t-4 border-[#17304c] pb-5 pt-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-2">
                <img src="/brand-mark.svg" alt="" className="size-11 object-contain"/>
                <span className="font-serif text-lg font-semibold text-[#17304c]">{t("Cash Chatter")}</span>
              </div>
              <div className="flex min-w-0 items-start gap-3">
              {snapshot.shopLogoPath && <img src={objectUrl(snapshot.shopLogoPath)} alt={t("{name} logo", { name: snapshot.shopName })} className="size-14 object-contain"/>}
              <div><h2 className="text-2xl font-bold">{snapshot.shopName}</h2>
                {snapshot.shopAddress && <p className="mt-1 text-sm">{snapshot.shopAddress}</p>}
                {snapshot.shopContact && <p className="text-sm">{snapshot.shopContact}</p>}
              </div>
              </div>
            </div>
            <div className="flex justify-between gap-4 border-y border-[#d7dce0] py-4">
              <div><p className="font-semibold">{snapshot.customerName}</p><p className="text-sm">{formatDate(snapshot.date)}</p></div>
              <strong>{t("Bill")} · {activeBill.number}</strong>
            </div>
          </div>
          <DocumentLineItemsTable items={printableItems} money={amount => money(amount, snapshot.currency)}/>
          <div className="ml-auto max-w-64 space-y-2 py-4 text-sm">
            <Line label={t("Subtotal")} amount={money(snapshot.subtotal, snapshot.currency)}/>
            {snapshot.gstApplicable && <Line label={t("GST ({rate}%)", { rate: snapshot.gstRate ?? 0 })} amount={money(snapshot.gstAmount, snapshot.currency)}/>}
            {snapshot.tip > 0 && <Line label={t("Tip")} amount={money(snapshot.tip, snapshot.currency)}/>}
            <Line label={t("Total")} amount={money(Number((snapshot as any).totalAmount ?? 0), snapshot.currency)} strong/>
            <Line label={t("Amount paid")} amount={money(activeBill.amountPaidNow, snapshot.currency)}/>
            <Line label={t("Amount due")} amount={money(activeBill.amountDueNow, snapshot.currency)} strong/>
          </div>
          <p className="border-t border-[#d7dce0] pt-4 text-sm">{snapshot.paymentMethod} · {snapshot.thankYou}</p>
          {snapshot.qrKind && snapshot.qrValue && <div className="mt-5 border-t border-[#d7dce0] pt-4 text-center">
            <p className="mb-2 text-sm font-semibold">{snapshot.qrLabel || t("Payment QR")}</p>
            {snapshot.qrKind === "image" ? <img src={objectUrl(snapshot.qrValue)} alt={t("Payment QR")} className="mx-auto size-44 object-contain"/> : qrDataUrl ? <img src={qrDataUrl} alt={t("Payment QR")} className="mx-auto size-44 object-contain"/> : <p className="text-sm">{t("Preparing payment QR…")}</p>}
            {snapshot.paymentLink && <a href={snapshot.paymentLink} target="_blank" rel="noreferrer" className="mt-2 block break-all text-xs underline">{snapshot.paymentLink}</a>}
            <p className="mt-2 text-xs">{snapshot.paymentNotice}</p>
          </div>}
          <p data-pdf-capture-hide="true" className="mt-8 border-t border-[#d7dce0] pt-3 text-right text-[10px] text-[#66717d]">Generated by Cash Chatter</p>
        </div>}
      </section>
    </section>

    {activeBill && <section className="border border-border bg-card p-5">
      <h2 className="text-lg font-semibold">{t("Manual payment record")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("Payments update the amount due only. They do not change the saved bill or verify a provider payment.")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-sm">{t("Outstanding")}: <strong>{money(activeBill.amountDueNow, snapshot?.currency)}</strong></span>
        <Button type="button" className="min-h-11" disabled={activeBill.amountDueNow <= 0} onClick={() => { setPaymentAmount(String(activeBill.amountDueNow)); setSettlingBill(activeBill); setPaymentRequestId(requestId()); }}>
          {t(activeBill.amountDueNow <= 0 ? "Paid in full" : "Record payment")}
        </Button>
      </div>
      {settlingBill && <form onSubmit={settle} className="mt-4 grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-medium">{t("Amount received")}<Input type="number" min="0.01" max={activeBill.amountDueNow} step="0.01" required className="min-h-11 text-base" value={paymentAmount} onChange={event => setPaymentAmount(event.target.value)}/></label>
        <label className="grid gap-1 text-xs font-medium">{t("Payment date")}<Input type="date" required className="min-h-11 text-base" value={paymentDate} onChange={event => setPaymentDate(event.target.value)}/></label>
        <label className="grid gap-1 text-xs font-medium">{t("Payment method")}<select className="min-h-11 rounded-md border border-border bg-background px-3 text-base" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value as typeof paymentMethod)}>{["Cash","UPI","Card","Bank"].map(method => <option key={method}>{t(method)}</option>)}</select></label>
        <div className="flex items-end gap-2"><Button type="submit" className="min-h-11" disabled={recordPayment.isPending}>{t("Save payment")}</Button><Button type="button" variant="outline" className="min-h-11" onClick={() => setSettlingBill(null)}>{t("Cancel")}</Button></div>
      </form>}
    </section>}
    <p className="flex items-start gap-2 text-xs text-muted-foreground"><ReceiptText size={15} className="mt-0.5 shrink-0"/>{t("Payment goes directly to the shop owner. Cash Chatter does not collect payments.")}</p>
  </div>;
}

function Line({ label, amount, strong = false }: { label: string; amount: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? "border-t border-[#17304c] pt-2 font-bold" : ""}`}><span>{label}</span><span className="shrink-0">{amount}</span></div>;
}
