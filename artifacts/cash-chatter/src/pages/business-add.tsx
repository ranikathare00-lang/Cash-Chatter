import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useLocation, useSearch } from "wouter";
import { format } from "date-fns";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { ScanLine, Camera, Check, Pencil, RotateCcw, BookmarkPlus, MessageCircle, Plus, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  BusinessEntryInputPaymentMethod,
  useGetMe, useListStores, useListCategories, useGetBusinessPreferences,
  useUpdateBusinessPreferences, useListBusinessEntries, useSaveBusinessEntry,
  useRecordBusinessPayment, getGetMeQueryKey, getListStoresQueryKey,
  getGetBusinessPreferencesQueryKey, getListCategoriesQueryKey, getListBusinessEntriesQueryKey,
  useListPaymentQrOptions, getListPaymentQrOptionsQueryKey,
} from "@workspace/api-client-react";
import type { BusinessEntry, BusinessEntryInput } from "@workspace/api-client-react";
import { useUpload } from "@workspace/object-storage-web";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { recognizeReceipt } from "@/lib/receipt-ocr";
import { receiptEntryType } from "@/lib/receipt-entry-mapping";
import {
  calculateBusinessEntryItems,
  makeBusinessEntryItem,
  type BusinessEntryItemDraft,
} from "@/lib/business-entry-items";
import { useI18n } from "@/i18n";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";

const moneyInput = (value: number | null | undefined) => value == null ? "" : String(value);
const dateNow = () => format(new Date(), "yyyy-MM-dd");
const newRequestId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const imageUrlForBrowser = (path: string) => path.startsWith("/objects/") ? `/api/storage${path}` : path;
const positiveId = (value: string | null) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const PRESET_DESCRIPTIONS = ["Daily Sales", "Stock", "Tea / Snacks", "Transport"];

export default function BusinessAdd() {
  const { t, money } = useI18n();
  const [, navigate] = useLocation();
  const search = useSearch();
  const searchParams = new URLSearchParams(search);
  const linkedStoreId = positiveId(searchParams.get("storeId"));
  const linkedEntryId = positiveId(searchParams.get("entryId"));
  const client = useQueryClient();
  const { toast } = useToast();
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: getListStoresQueryKey() } });
  const [storeId, setStoreId] = useState<number>(() => linkedStoreId ?? (getSelectedStoreId() ?? 0));
  const prefs = useGetBusinessPreferences({ query: { enabled: !!me.data, queryKey: getGetBusinessPreferencesQueryKey() } });
  const paymentOptions = useListPaymentQrOptions({ query: { enabled: !!me.data, queryKey: getListPaymentQrOptionsQueryKey() } });
  const savePrefs = useUpdateBusinessPreferences();
  const currency = prefs.data?.currency ?? "INR";
  const selectedStore = stores.data?.find(store => store.id === storeId);
  const categories = useListCategories(storeId, { query: { enabled: !!storeId && !!me.data, queryKey: getListCategoriesQueryKey(storeId) } });
  const entryParams = linkedEntryId ? { storeId } : { storeId, currency };
  const entries = useListBusinessEntries(entryParams, { query: { enabled: !!storeId && !!me.data, queryKey: getListBusinessEntriesQueryKey(entryParams) } });
  const saveEntry = useSaveBusinessEntry();
  const recordPayment = useRecordBusinessPayment();
  const upload = useUpload();
  const [entryType, setEntryType] = useState<"income" | "expense">("income");
  const [description, setDescription] = useState("");
  const [party, setParty] = useState("");
  const [partyPhone, setPartyPhone] = useState("");
  const [hasItems, setHasItems] = useState(false);
  const [entryItems, setEntryItems] = useState<BusinessEntryItemDraft[]>([makeBusinessEntryItem(), makeBusinessEntryItem()]);
  const [scannedPrintedAmount, setScannedPrintedAmount] = useState<number | null>(null);
  const [scannedTaxPaid, setScannedTaxPaid] = useState<number | null>(null);
  const [savedShortcuts, setSavedShortcuts] = useState<string[]>([]);
  const [shortcutsLoadedFor, setShortcutsLoadedFor] = useState("");
  const amountInputRef = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(dateNow());
  const [amount, setAmount] = useState("");
  const [amountPaid, setAmountPaid] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<BusinessEntryInputPaymentMethod>("Cash");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [gstApplicable, setGstApplicable] = useState(false);
  const [gstRate, setGstRate] = useState("5");
  const [customGstRate, setCustomGstRate] = useState("");
  const [amountType, setAmountType] = useState<"inclusive" | "exclusive">("inclusive");
  const [interstate, setInterstate] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [scanned, setScanned] = useState(false);
  const [scanKind, setScanKind] = useState<"receipt" | "barcode" | "upi" | "einvoice" | "text">("receipt");
  const [scanNote, setScanNote] = useState("");
  const [needsReview, setNeedsReview] = useState(false);
  const [scanStatus, setScanStatus] = useState("");
  const [editing, setEditing] = useState<BusinessEntry | null>(null);
  const [settling, setSettling] = useState<BusinessEntry | null>(null);
  const [settlementAmount, setSettlementAmount] = useState("");
  const [settlementDate, setSettlementDate] = useState(dateNow());
  const [settlementMethod, setSettlementMethod] = useState<"Cash" | "UPI" | "Card" | "Bank">("Cash");
  const [barcode, setBarcode] = useState("");
  const [barcodePrice, setBarcodePrice] = useState("");
  const [barcodeName, setBarcodeName] = useState("");
  const [confirmedScan, setConfirmedScan] = useState(false);
  const [formRequestId, setFormRequestId] = useState(newRequestId);
  const attemptedScanRequest = useRef("");
  const calculatedItems = useMemo(
    () => hasItems ? calculateBusinessEntryItems(entryItems, amountType) : null,
    [hasItems, entryItems, amountType],
  );
  const handledEntryLink = useRef("");
  const shortcutsStorageKey = me.data?.id && storeId
    ? `cash-chatter:description-shortcuts:${me.data.id}:${storeId}`
    : "";

  useEffect(() => {
    if (!shortcutsStorageKey) return;
    try {
      const saved = JSON.parse(localStorage.getItem(shortcutsStorageKey) ?? "[]");
      setSavedShortcuts(Array.isArray(saved)
        ? saved.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).slice(0, 20)
        : []);
    } catch {
      setSavedShortcuts([]);
    }
    setShortcutsLoadedFor(shortcutsStorageKey);
  }, [shortcutsStorageKey]);

  useEffect(() => {
    if (!shortcutsStorageKey || shortcutsLoadedFor !== shortcutsStorageKey) return;
    try { localStorage.setItem(shortcutsStorageKey, JSON.stringify(savedShortcuts)); }
    catch { /* Shortcuts remain available for this page when browser storage is unavailable. */ }
  }, [shortcutsStorageKey, shortcutsLoadedFor, savedShortcuts]);

  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  useEffect(() => {
    if (!stores.data?.length) return;
    if (linkedStoreId && stores.data.some(s => s.id === linkedStoreId)) {
      setStoreId(linkedStoreId);
      return;
    }
    if (!stores.data.some(s => s.id === storeId)) setStoreId(stores.data[0].id);
  }, [stores.data, storeId, linkedStoreId]);
  useEffect(() => {
    if (storeId) setSelectedStoreId(storeId);
  }, [storeId]);
  useEffect(() => {
    if (hasItems && calculatedItems) setAmount(calculatedItems.total.toFixed(2));
  }, [hasItems, calculatedItems?.total]);

  const availableRates = useMemo(() => {
    const rates = ["0", "5", "18", "40"];
    if (date < "2025-09-22") rates.splice(2, 0, "12", "28");
    return rates;
  }, [date]);

  const reset = () => {
    setEditing(null); setEntryType("income"); setDescription(""); setParty(""); setPartyPhone(""); setDate(dateNow());
    setAmount(""); setAmountPaid(""); setPaymentMethod("Cash"); setCategoryId(null); setImageUrl(null);
    setHasItems(false); setEntryItems([makeBusinessEntryItem(), makeBusinessEntryItem()]);
    setScannedPrintedAmount(null); setScannedTaxPaid(null);
    setGstApplicable(false); setGstRate("5"); setCustomGstRate(""); setAmountType("inclusive");
    setInterstate(false); setDueDate(""); setScanned(false); setScanKind("receipt"); setScanNote("");
    setNeedsReview(false); setConfirmedScan(false); setScanStatus("");
    setFormRequestId(newRequestId()); attemptedScanRequest.current = "";
    requestAnimationFrame(() => amountInputRef.current?.focus({ preventScroll: true }));
  };

  const saveDescriptionShortcut = () => {
    const value = description.trim();
    if (!value || [...PRESET_DESCRIPTIONS.map(shortcut => t(shortcut)), ...savedShortcuts].some(item => item.toLowerCase() === value.toLowerCase())) return;
    setSavedShortcuts(current => [...current, value].slice(-20));
    toast({ title: t("Shortcut saved") });
  };

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["/api/business/entries"] });
    void client.invalidateQueries({ queryKey: ["/api/business/reports"] });
    void client.invalidateQueries({ queryKey: ["/api/entries"] });
    void client.invalidateQueries({ queryKey: ["/api/reports"] });
  };

  const onImage = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 8 * 1024 * 1024) {
      setScanStatus(t("Choose an image smaller than 8 MB.")); return;
    }
    setScanned(true); setNeedsReview(true); setConfirmedScan(false);
    setScanStatus(t("Reading the image on this device…"));
    const [uploadResult, recognized, codeText] = await Promise.all([
      upload.uploadFile(file).catch(() => null),
      recognizeReceipt(file, progress => setScanStatus(`${t("Reading receipt")} ${Math.round(progress * 100)}%`)).catch(() => null),
      (async () => {
        const url = URL.createObjectURL(file);
        try { return (await new BrowserMultiFormatReader().decodeFromImageUrl(url)).getText(); }
        catch { return ""; }
        finally { URL.revokeObjectURL(url); }
      })(),
    ]);
    if (uploadResult?.objectPath) setImageUrl(uploadResult.objectPath.startsWith("/objects") ? uploadResult.objectPath : `/objects${uploadResult.objectPath}`);
    if (recognized?.description) setDescription(recognized.description);
    if (recognized?.amount != null) setAmount(moneyInput(recognized.amount));
    setScannedPrintedAmount(recognized?.amount ?? null);
    setScannedTaxPaid(recognized?.taxPaid ?? null);
    if (recognized?.date) setDate(recognized.date);
    if (recognized?.partyName) setParty(recognized.partyName);
    if (recognized?.items?.length) {
      setHasItems(true);
      setEntryItems(recognized.items.map(item => ({
        description: item.description,
        quantity: String(item.quantity),
        unitPrice: String(item.unitPrice),
        gstRate: String(item.gstRate ?? 0),
      })));
    } else if (recognized?.taxPaid && recognized.amount != null && recognized.amount > recognized.taxPaid) {
      const inferredRate = Math.round((recognized.taxPaid / (recognized.amount - recognized.taxPaid)) * 100_000) / 1000;
      setGstApplicable(true);
      setAmountType("inclusive");
      if (["0", "5", "12", "18", "28", "40"].includes(String(inferredRate))) {
        setGstRate(String(inferredRate)); setCustomGstRate("");
      } else {
        setGstRate("custom"); setCustomGstRate(inferredRate.toFixed(3));
      }
    }
    if (recognized) setEntryType(current => receiptEntryType(recognized.direction, current));
    if (recognized?.paymentMethod) setPaymentMethod(recognized.paymentMethod);
    if (recognized?.categoryName) {
      const category = categories.data?.find(c => c.name.trim().toLowerCase() === recognized.categoryName?.trim().toLowerCase());
      if (category?.id) setCategoryId(category.id);
    }
    if (codeText) {
      const digits = codeText.replace(/\D/g, "");
      const isUpi = codeText.startsWith("upi://pay");
      const isBarcode = /^\d{6,18}$/.test(digits) && codeText.length <= 24;
      if (isUpi) {
        const params = new URL(codeText).searchParams;
        setEntryType("expense"); setPaymentMethod("UPI"); setScanKind("upi");
        if (params.get("am")) setAmount(params.get("am")!);
        if (params.get("pn")) setParty(params.get("pn")!);
        setScanNote(`UPI QR: ${params.get("pa") ?? ""}${params.get("tn") ? ` · ${params.get("tn")}` : ""}`);
      } else if (isBarcode) {
        setScanKind("barcode"); setBarcode(digits);
        setScanNote(`${t("Barcode")}: ${digits}`);
        void fetch(`/api/business/barcodes/${digits}`, { credentials: "include" }).then(r => r.ok ? r.json() : {})
          .then((saved: { name?: string; price?: number }) => {
            if (saved.name) { setDescription(saved.name); setBarcodeName(saved.name); }
            if (saved.price != null) { setAmount(String(saved.price)); setBarcodePrice(String(saved.price)); }
          }).catch(() => undefined);
      } else {
        setScanKind(/invoice|gstin|irn/i.test(codeText) ? "einvoice" : "text");
        setScanNote(codeText.slice(0, 4000));
      }
    }
    const complete = !!recognized?.description && recognized.amount != null && !!recognized.date;
    setScanStatus(uploadResult
      ? complete ? t("Details found. Confirm them, then save as a draft for review.") : t("Some details could not be read. Complete the missing fields before saving.")
      : t("The image could not be saved privately. Please try again; no entry was saved."));
    if (!uploadResult) setImageUrl(null);
  };

  const editEntry = useCallback((entry: BusinessEntry) => {
    if (entry.legacy) {
      setSelectedStoreId(entry.storeId);
      navigate(`/cashbook?storeId=${entry.storeId}&date=${entry.date}&entryId=${entry.id}&edit=1`);
      return;
    }
    setEditing(entry); setEntryType(entry.type); setDescription(entry.description); setParty(entry.party ?? "");
    setPartyPhone(entry.partyPhone ?? "");
    setDate(entry.date); setAmount(moneyInput(entry.amount)); setAmountPaid(moneyInput(entry.amountPaid));
    const existingItems = (entry.items ?? []).map(item => ({
      description: item.description,
      quantity: String(item.quantity),
      unitPrice: String(item.unitPrice),
      gstRate: String(item.gstRate ?? 0),
    }));
    setHasItems(existingItems.length > 0);
    setEntryItems(existingItems.length ? existingItems : [makeBusinessEntryItem(), makeBusinessEntryItem()]);
    setPaymentMethod(entry.paymentMethod); setCategoryId(entry.categoryId ?? null); setImageUrl(entry.imageUrl ?? null);
    setGstApplicable(!!entry.gstApplicable); setGstRate(String(entry.gstRate ?? "5"));
    setAmountType(entry.amountType ?? "inclusive"); setInterstate(!!entry.interstate); setDueDate(entry.dueDate ?? "");
    setNeedsReview(false); setScanned(false); setConfirmedScan(false);
    document.getElementById("business-entry-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [navigate]);

  useEffect(() => {
    if (!linkedEntryId || !linkedStoreId) {
      handledEntryLink.current = "";
      return;
    }
    const linkKey = `${linkedStoreId}:${linkedEntryId}`;
    if (handledEntryLink.current === linkKey || storeId !== linkedStoreId || entries.isLoading) return;
    if (entries.isError) {
      handledEntryLink.current = linkKey;
      toast({ title: t("Could not load the entry."), variant: "destructive" });
      navigate(`/add?storeId=${linkedStoreId}`, { replace: true });
      return;
    }
    if (!entries.data) return;
    handledEntryLink.current = linkKey;
    const entry = entries.data.find(item => item.id === linkedEntryId && item.storeId === linkedStoreId);
    if (!entry) {
      toast({ title: t("Could not load the entry."), variant: "destructive" });
      navigate(`/add?storeId=${linkedStoreId}`, { replace: true });
      return;
    }
    editEntry(entry);
    navigate(`/add?storeId=${linkedStoreId}`, { replace: true });
  }, [linkedEntryId, linkedStoreId, storeId, entries.data, entries.isError, entries.isLoading, editEntry, navigate, t, toast]);

  const persistEntry = (retry = false) => {
    if (!storeId || !description.trim() || !date || !amount ||
      (hasItems && !calculatedItems) || (scanned && (!confirmedScan || !imageUrl))) return;
    if (scanned && attemptedScanRequest.current === formRequestId && !retry) return;
    if (scanned) attemptedScanRequest.current = formRequestId;
    const numericAmount = hasItems ? calculatedItems!.total : Number(amount);
    const numericPaid = paymentMethod === "Credit" ? 0 : amountPaid === "" ? undefined : Number(amountPaid);
    if ((paymentMethod === "Credit" || (numericPaid != null && numericPaid < numericAmount)) && !party.trim()) {
      toast({
        title: t("Add a customer or supplier"),
        description: t("Enter a party name to track an amount due."),
        variant: "destructive",
      });
      return;
    }
    const body: BusinessEntryInput = {
      ...(editing ? { entryId: editing.id } : {}),
      storeId, description: description.trim(), date, amount: numericAmount, type: entryType, currency: editing?.currency ?? currency,
      paymentMethod, requestId: editing?.requestId ?? formRequestId, party: party.trim() || undefined,
      partyPhone: partyPhone.trim() || undefined,
      ...(hasItems && calculatedItems ? { items: calculatedItems.inputs } : {}),
      categoryId, imageUrl: imageUrl ?? undefined, gstApplicable,
      gstRate: gstApplicable ? Number(gstRate === "custom" ? customGstRate : gstRate) : undefined,
      amountType, interstate, dueDate: dueDate || undefined, amountPaid: numericPaid,
      scanned, scanKind: scanned ? scanKind : undefined, scanNote: scanned ? scanNote : undefined,
      needsReview: scanned || needsReview, dateConfirmed: scanned && confirmedScan,
      amountConfirmed: scanned && confirmedScan,
    };
    saveEntry.mutate({ data: body }, {
      onSuccess: () => {
        invalidate(); toast({ title: t(scanned ? "Saved for review" : "Entry saved!") }); reset();
      },
      onError: () => toast({ title: t("Could not save entry"), description: t("Check the date and amount, then try again."), variant: "destructive" }),
    });
  };
  const submit = (event: FormEvent) => { event.preventDefault(); persistEntry(true); };
  useEffect(() => {
    if (scanned && confirmedScan && imageUrl && date && description.trim() && amount && !saveEntry.isPending) {
      persistEntry();
    }
  }, [scanned, confirmedScan, imageUrl, date, description, amount, saveEntry.isPending]);

  const savePayment = (event: FormEvent) => {
    event.preventDefault();
    if (!settling || !settlementAmount) return;
    recordPayment.mutate({ entryId: settling.id, data: { amount: Number(settlementAmount), date: settlementDate, paymentMethod: settlementMethod, requestId: newRequestId() } }, {
      onSuccess: () => { invalidate(); setSettling(null); setSettlementAmount(""); toast({ title: t("Payment recorded") }); },
      onError: () => toast({ title: t("Could not record payment"), description: t("Check the amount due and try again."), variant: "destructive" }),
    });
  };

  const formCurrency = editing?.currency ?? currency;
  const presetShortcuts = PRESET_DESCRIPTIONS.map(shortcut => t(shortcut));
  const upiOption = paymentOptions.data?.find(option => option.kind === "upi");
  const shareCreditReminder = (entry: BusinessEntry) => {
    if (!upiOption || !entry.party || entry.amountDue <= 0) {
      toast({ title: t("Save a UPI ID in Settings first."), variant: "destructive" });
      return;
    }
    const due = new Intl.NumberFormat("en-IN", { style: "currency", currency: entry.currency }).format(entry.amountDue);
    const message = t(
      "Hello {name}, your amount due of {amount} for {description} at {shop} is pending. You can pay using UPI ID {upi}. Thank you.",
      { name: entry.party, amount: due, description: entry.description, shop: selectedStore?.name ?? "", upi: upiOption.value },
    );
    const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const rememberBarcode = async () => {
    if (!barcode || !barcodeName.trim() || !barcodePrice) return;
    try {
      const response = await fetch(`/api/business/barcodes/${barcode}`, {
        method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: barcodeName.trim(), price: Number(barcodePrice), currency }),
      });
      if (!response.ok) throw new Error("failed");
      toast({ title: t("Product saved on this account") });
    } catch { toast({ title: t("Could not save this product"), variant: "destructive" }); }
  };

  if (me.isLoading || stores.isLoading) return <div className="mx-auto max-w-4xl space-y-4 p-6"><div className="h-8 w-48 animate-pulse bg-secondary"/><div className="h-72 animate-pulse bg-secondary"/></div>;
  if (!me.data) return null;
  if (!stores.data?.length) return <section className="mx-auto max-w-2xl border border-border bg-card p-8"><h1 className="text-2xl font-semibold">{t("Start with your shop")}</h1><p className="mt-2 text-muted-foreground">{t("Create a shop first so every entry stays in the right business.")}</p><Button className="mt-5 min-h-11" onClick={() => navigate("/stores")}>{t("Create or choose a shop")}</Button></section>;

  return <div className="mx-auto max-w-5xl space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
      <div><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Cash Chatter")}</p><h1 className="mt-1 text-3xl font-bold">{t("Add income or expense")}</h1><p className="mt-1 text-sm text-muted-foreground">{t("Scan a receipt or enter a transaction. Scanned details are saved as review drafts.")}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={t("Choose shop")} className="min-h-11 max-w-[220px] rounded-md border border-border bg-card px-3 text-base" value={storeId} onChange={e => setStoreId(Number(e.target.value))}>
          {stores.data.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label={t("Currency for new entries")} className="min-h-11 rounded-md border border-border bg-card px-3 text-base" value={currency} disabled={savePrefs.isPending}
        onChange={e => savePrefs.mutate({ data: { currency: e.target.value as "INR" | "USD" } }, {
          onSuccess: () => { void client.invalidateQueries({ queryKey: getGetBusinessPreferencesQueryKey() }); void client.invalidateQueries({ queryKey: ["/api/business/entries"] }); },
        })}>
          <option value="INR">₹ INR</option><option value="USD">$ USD</option>
        </select>
      </div>
    </header>

    <form id="business-entry-form" onSubmit={submit} className="space-y-4 border border-border bg-card p-4 sm:p-7">
      <div className="grid grid-cols-2 gap-2" role="group" aria-label={t("Entry type")}>
        {(["income", "expense"] as const).map(type => (
          <button
            key={type}
            type="button"
            aria-pressed={entryType === type}
            onClick={() => setEntryType(type)}
            className={`min-h-14 rounded-md border-2 px-3 text-base font-bold transition-colors ${entryType === type ? "border-primary bg-primary text-primary-foreground shadow-sm" : "border-border bg-background hover:bg-secondary"}`}
          >
            {t(type === "income" ? "Money In (+)" : "Money Out (−)")}
          </button>
        ))}
      </div>

      <section className="space-y-3 rounded-md border border-border bg-background p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-semibold"><ScanLine size={18}/>{t("Scan Receipt")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("Read a receipt, review the details, then save.")}</p>
          </div>
          <label className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90">
            <Camera size={17}/>{t("Scan or choose image")}
            <input data-testid="input-business-scan" className="sr-only" type="file" accept="image/*" capture="environment"
              onChange={event => { void onImage(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }}/>
          </label>
        </div>
        {scanStatus && <p role="status" className="text-sm">{scanStatus}</p>}
        {imageUrl && <div className="flex items-center gap-3 rounded-md bg-secondary p-3">
          <img src={imageUrlForBrowser(imageUrl)} alt={t("Receipt")} className="size-14 rounded object-cover"/>
          <span className="text-sm">{t("Private receipt attached")}</span>
          <button type="button" className="ml-auto min-h-11 px-3 text-sm underline" onClick={() => setImageUrl(null)}>{t("Remove")}</button>
        </div>}
        {scanned && <div className="space-y-3 border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">{t("Review draft — nothing is paid automatically.")}</p>
          {scanKind === "barcode" && <div className="grid gap-2 sm:grid-cols-[1fr_150px_auto]">
            <Input aria-label={t("Product name")} className="min-h-11 text-base" value={barcodeName || description} onChange={event => { setBarcodeName(event.target.value); setDescription(event.target.value); }} placeholder={t("Product name")}/>
            <Input aria-label={t("Product price")} type="number" step="0.01" className="min-h-11 text-base" value={barcodePrice || amount} onChange={event => { setBarcodePrice(event.target.value); setAmount(event.target.value); }} placeholder={t("Price")}/>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => void rememberBarcode()}>{t("Remember product")}</Button>
          </div>}
          {hasItems && calculatedItems && scannedPrintedAmount != null &&
            Math.round(calculatedItems.total * 100) !== Math.round(scannedPrintedAmount * 100) &&
            <p role="alert" className="font-medium">{t("The item total differs from the receipt total. Review the rate, quantity, GST and amount type.")}</p>}
          {scannedTaxPaid != null && scannedTaxPaid > 0 &&
            <p>{t("Receipt GST detected: {amount}. Please verify it.", { amount: money(scannedTaxPaid) })}</p>}
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" checked={confirmedScan} onChange={event => setConfirmedScan(event.target.checked)} className="size-5 accent-primary"/>
            {t("I checked the amount and receipt date.")}
          </label>
          {scanKind === "upi" && <p>{t("This QR only fills details. It never initiates or confirms payment.")}</p>}
        </div>}
      </section>

      <div className="space-y-2">
        <Label htmlFor="business-amount" className="text-sm font-semibold">{t("Amount")} ({formCurrency})</Label>
        <Input
          ref={amountInputRef}
          id="business-amount"
          data-testid="input-business-amount"
          type="number"
          min="0.01"
          step="0.01"
          inputMode="decimal"
          autoFocus={!editing}
          className="h-[4.5rem] rounded-md text-3xl font-bold tabular-nums"
          placeholder="0.00"
          required
          readOnly={hasItems}
          value={amount}
          onChange={e => setAmount(e.target.value)}
        />
      </div>

      <div className="space-y-2">
        <Label className="text-sm font-semibold">{t("Payment method")}</Label>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label={t("Payment method")}>
          {([
            { value: "Cash", label: t("Cash") },
            { value: "UPI", label: t("UPI / PhonePe") },
            { value: "Bank", label: t("Bank") },
          ] as const).map(method => (
            <button
              key={method.value}
              type="button"
              aria-pressed={paymentMethod === method.value}
              onClick={() => { setPaymentMethod(method.value); setAmountPaid(""); }}
              className={`min-h-11 rounded-md border px-2 text-sm font-semibold whitespace-nowrap ${paymentMethod === method.value ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-secondary"}`}
            >
              {method.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="business-description" className="text-sm font-semibold">{t("Description")}</Label>
          <Button type="button" variant="ghost" size="sm" className="min-h-11 gap-1 px-2" disabled={!description.trim() || shortcutsLoadedFor !== shortcutsStorageKey} onClick={saveDescriptionShortcut}>
            <BookmarkPlus size={16}/>{t("Save shortcut")}
          </Button>
        </div>
        <Input id="business-description" data-testid="input-business-description" className="min-h-12 text-base" maxLength={2000} required value={description} onChange={e => setDescription(e.target.value)}/>
        <div className="flex flex-wrap gap-2" aria-label={t("Description shortcuts")}>
          {[...presetShortcuts, ...(shortcutsLoadedFor === shortcutsStorageKey ? savedShortcuts : [])]
            .filter((value, index, all) => all.findIndex(item => item.toLowerCase() === value.toLowerCase()) === index)
            .map((shortcut, index) => {
              const isSaved = !presetShortcuts.some(item => item.toLowerCase() === shortcut.toLowerCase());
              return (
                <span key={`${shortcut}-${index}`} className="inline-flex max-w-full items-center overflow-hidden rounded-full border border-border bg-background">
                  <button type="button" onClick={() => setDescription(shortcut)} className="min-h-10 max-w-[220px] truncate px-3 text-xs font-medium hover:bg-secondary">{t(shortcut)}</button>
                  {isSaved && <button type="button" aria-label={t("Remove shortcut {name}", { name: shortcut })} className="min-h-10 min-w-10 px-2 text-muted-foreground hover:text-destructive" onClick={() => setSavedShortcuts(current => current.filter(item => item !== shortcut))}>×</button>}
                </span>
              );
            })}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="business-party" className="text-sm font-semibold">{t(entryType === "income" ? "Customer" : "Supplier")} {paymentMethod === "Credit" ? "" : t("(optional)")}</Label>
          <Input id="business-party" data-testid="input-business-party" className="min-h-11 text-base" maxLength={200} value={party} onChange={e => setParty(e.target.value)} autoComplete="organization"/>
        </div>
        <div className="space-y-2">
          <Label htmlFor="business-party-phone" className="text-sm font-semibold">{t("Party phone")} {t("(optional)")}</Label>
          <Input id="business-party-phone" data-testid="input-business-party-phone" type="tel" inputMode="tel" autoComplete="tel"
            className="min-h-11 text-base" maxLength={30} value={partyPhone} onChange={event => setPartyPhone(event.target.value)}/>
        </div>
        <label className={`flex min-h-11 items-center gap-3 rounded-md border px-3 text-sm font-semibold ${paymentMethod === "Credit" ? "border-primary bg-primary/5" : "border-border"}`}>
          <input
            type="checkbox"
            data-testid="toggle-credit-entry"
            checked={paymentMethod === "Credit"}
            onChange={event => {
              if (event.target.checked) { setPaymentMethod("Credit"); setAmountPaid("0"); }
              else { setPaymentMethod("Cash"); setAmountPaid(""); }
            }}
            className="size-5 shrink-0 accent-primary"
          />
          <span>{t("Unpaid / Credit (Udhaar)")}</span>
        </label>
      </div>

      <section className="space-y-3 rounded-md border border-border p-4">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
          <input type="checkbox" checked={hasItems} onChange={event => {
            setHasItems(event.target.checked);
            if (event.target.checked && entryItems.length < 2) setEntryItems([makeBusinessEntryItem(), makeBusinessEntryItem()]);
          }} className="size-5 accent-primary"/>
          <span>{t("+ Add 2 or more items")}</span>
        </label>
        {hasItems && <div className="space-y-3">
          {entryItems.map((item, index) => {
            const line = calculateBusinessEntryItems([item], amountType);
            const updateItem = (field: keyof BusinessEntryItemDraft, value: string) =>
              setEntryItems(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row));
            return <div key={index} className="grid grid-cols-2 gap-3 rounded-md border border-border bg-background p-3 sm:grid-cols-[minmax(0,1fr)_100px_120px_95px_100px_auto] sm:items-end">
              <label className="col-span-2 grid min-w-0 gap-1 text-xs font-medium sm:col-span-1">{t("Item name")}
                <Input className="min-h-11 text-base" maxLength={300} value={item.description} onChange={event => updateItem("description", event.target.value)} required/>
              </label>
              <label className="grid gap-1 text-xs font-medium">{t("Quantity")}
                <Input type="number" min="0.001" max="1000000" step="0.001" inputMode="decimal" className="min-h-11 text-base" value={item.quantity} onChange={event => updateItem("quantity", event.target.value)} required/>
              </label>
              <label className="grid gap-1 text-xs font-medium">{t("Rate")}
                <Input type="number" min="0" step="0.01" inputMode="decimal" className="min-h-11 text-base" value={item.unitPrice} onChange={event => updateItem("unitPrice", event.target.value)} required/>
              </label>
              {formCurrency === "INR" && <label className="grid gap-1 text-xs font-medium">{t("GST %")}
                <Input type="number" min="0" max="100" step="0.001" inputMode="decimal" className="min-h-11 text-base" value={item.gstRate} onChange={event => updateItem("gstRate", event.target.value)} required/>
              </label>}
              <div className="grid gap-1 text-xs font-medium"><span>{t("Line total")}</span>
                <div className="flex min-h-11 items-center rounded-md bg-secondary px-3 text-sm font-semibold">{line ? money(line.total) : "—"}</div>
              </div>
              <Button type="button" variant="ghost" className="min-h-11 min-w-11 self-end text-muted-foreground hover:text-destructive"
                aria-label={t("Remove item")} disabled={entryItems.length <= 2}
                onClick={() => setEntryItems(current => current.filter((_, rowIndex) => rowIndex !== index))}>
                <Trash2 size={16}/>
              </Button>
            </div>;
          })}
          <Button type="button" variant="outline" className="min-h-11 gap-2" disabled={entryItems.length >= 100}
            onClick={() => setEntryItems(current => [...current, makeBusinessEntryItem()])}>
            <Plus size={15}/>{t("Add another item")}
          </Button>
          <div className="flex justify-between border-t border-border pt-3 font-semibold">
            <span>{t("Grand total")}</span><span>{calculatedItems ? money(calculatedItems.total) : "—"}</span>
          </div>
          {formCurrency === "INR" && <label className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" checked={amountType === "inclusive"} onChange={event => setAmountType(event.target.checked ? "inclusive" : "exclusive")} className="size-5 accent-primary"/>
            {t("Item rates include GST")}
          </label>}
        </div>}
      </section>

      <details className="rounded-md border border-border">
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 text-sm font-semibold">{t("More details (optional)")}<span aria-hidden="true" className="text-muted-foreground">+</span></summary>
        <div className="space-y-4 border-t border-border p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="business-date">{t("Date")}</Label><Input id="business-date" type="date" className="min-h-11 text-base" required value={date} onChange={e => setDate(e.target.value)}/></div>
            <div className="space-y-2"><Label htmlFor="business-category">{t("Expense Category")}</Label><select id="business-category" className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-base" value={categoryId ?? ""} onChange={e => setCategoryId(e.target.value ? Number(e.target.value) : null)}><option value="">{t("Uncategorized")}</option>{categories.data?.filter(c => c.id != null).map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></div>
            {paymentMethod !== "Credit" && <div className="space-y-2"><Label htmlFor="business-paid">{t("Amount paid now")} ({formCurrency})</Label><Input id="business-paid" type="number" min="0" step="0.01" inputMode="decimal" className="min-h-11 text-base" placeholder={amount || "0.00"} value={amountPaid} onChange={e => setAmountPaid(e.target.value)}/><p className="text-xs text-muted-foreground">{t("Leave blank if paid in full.")}</p></div>}
            <div className="space-y-2"><Label htmlFor="business-due-date">{t("Due date")} {t("(optional)")}</Label><Input id="business-due-date" type="date" className="min-h-11 text-base" value={dueDate} onChange={e => setDueDate(e.target.value)}/></div>
            <div className="space-y-2"><Label htmlFor="business-card-method">{t("Other payment method")}</Label><select id="business-card-method" className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-base" value={paymentMethod === "Card" ? "Card" : "quick"} onChange={e => { if (e.target.value === "Card") { setPaymentMethod("Card"); setAmountPaid(""); } else if (paymentMethod === "Card") { setPaymentMethod("Cash"); setAmountPaid(""); } }}><option value="quick">{t("Use quick payment buttons")}</option><option value="Card">{t("Card")}</option></select></div>
          </div>
          {formCurrency === "INR" && <section className="space-y-4 border-t border-border pt-4">
            {!hasItems && <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" checked={gstApplicable} onChange={e => setGstApplicable(e.target.checked)} className="size-5 accent-primary"/>{t(entryType === "expense" ? "GST paid within cost" : "GST applies to this entry")}</label>}
            {hasItems && <p className="text-sm text-muted-foreground">{t("GST rates are set separately for each item.")}</p>}
            {!hasItems && gstApplicable && <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2"><Label htmlFor="gst-rate">{t("GST rate")}</Label><select id="gst-rate" className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-base" value={gstRate} onChange={e => setGstRate(e.target.value)}>{availableRates.map(rate => <option key={rate} value={rate}>{rate}%</option>)}<option value="custom">{t("Custom rate")}</option></select></div>
              {gstRate === "custom" && <div className="space-y-2"><Label htmlFor="custom-gst-rate">{t("Custom GST rate")}</Label><Input id="custom-gst-rate" type="number" min="0" max="100" step="0.001" className="min-h-11 text-base" value={customGstRate} onChange={e => setCustomGstRate(e.target.value)} required/></div>}
              <div className="space-y-2"><Label htmlFor="gst-basis">{t("Amount includes GST")}</Label><select id="gst-basis" className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-base" value={amountType} onChange={e => setAmountType(e.target.value as "inclusive" | "exclusive")}><option value="inclusive">{t("Inclusive")}</option><option value="exclusive">{t("Exclusive")}</option></select></div>
            </div>}
            {(hasItems || gstApplicable) && <div className="grid gap-4 sm:grid-cols-3">
              {hasItems && <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-3"><input type="checkbox" checked={interstate} onChange={e => setInterstate(e.target.checked)} className="size-5 accent-primary"/>{t("Interstate supply (IGST)")}</label>}
              <p className="text-xs text-muted-foreground sm:col-span-3">{t("GST figures are an estimate for record keeping, not tax advice. Confirm rates and treatment with your accountant.")}</p>
            </div>}
          </section>}
        </div>
      </details>

      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <Button data-testid="button-save-business-entry" type="submit" disabled={saveEntry.isPending || upload.isUploading || !storeId || (scanned && !confirmedScan)} className="min-h-12 flex-1 text-base">{saveEntry.isPending ? t("Saving…") : editing ? t("Save changes") : scanned ? t("Confirm and save review draft") : t("Save entry")}</Button>
        {editing && <Button type="button" variant="outline" className="min-h-12" onClick={reset}><RotateCcw size={16}/>{t("Cancel edit")}</Button>}
        {!scanned && <Button type="button" variant="outline" className="min-h-12" onClick={reset}>{t("Clear form")}</Button>}
      </div>
    </form>

    <section className="border border-border bg-card">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border p-4 sm:p-6"><div><h2 className="text-xl font-semibold">{t("Recent entries")}</h2><p className="text-sm text-muted-foreground">{t("Current shop · {name}", { name: selectedStore?.name ?? "" })}</p></div><a href="/entries" className="min-h-11 self-center px-3 py-2 text-sm font-semibold underline">{t("Search full history")}</a></div>
      {entries.isLoading ? <div className="space-y-3 p-5"><div className="h-12 animate-pulse bg-secondary"/><div className="h-12 animate-pulse bg-secondary"/></div>
        : entries.isError ? <div role="alert" className="p-5 text-sm text-destructive">{t("Recent entries could not load.")} <button className="underline" onClick={() => entries.refetch()}>{t("Retry")}</button></div>
        : !entries.data?.length ? <p className="p-8 text-center text-sm text-muted-foreground">{t("No entries yet.")}</p>
        : <div className="divide-y divide-border">{[...entries.data].reverse().slice(0, 12).map(entry => <article key={entry.id} className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1"><p className="truncate font-semibold">{entry.description}</p><p className="mt-1 text-xs text-muted-foreground">{entry.date} · {entry.party || t("No customer or supplier")}</p>
            {entry.needsReview && <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900"><Pencil size={12}/>{t("Needs review")}</span>}
            {entry.amountDue > 0 && <span className="mt-2 inline-flex items-center rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">{t("Unpaid")}: {new Intl.NumberFormat(undefined, { style: "currency", currency: entry.currency }).format(entry.amountDue)}</span>}
          </div>
          <span className="numeric whitespace-nowrap text-right font-semibold">{new Intl.NumberFormat(undefined, { style: "currency", currency: entry.currency }).format(entry.totalAmount)}</span>
          {entry.amountDue > 0 && !entry.legacy && <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" className="min-h-11 gap-2" disabled={recordPayment.isPending} onClick={() => { setSettling(entry); setSettlementAmount(String(entry.amountDue)); }}>{t("Record payment")}</Button>
            {entry.type === "income" && <div className="flex flex-col items-start gap-1">
              <Button type="button" variant="outline" className="min-h-11 gap-2" disabled={!upiOption || !entry.party} onClick={() => shareCreditReminder(entry)}><MessageCircle size={16}/>{t("Send WhatsApp reminder")}</Button>
              {!upiOption && <button type="button" className="text-xs text-primary underline" onClick={() => navigate("/settings")}>{t("Add a UPI ID in Settings to enable reminders.")}</button>}
              {!entry.party && <span className="text-xs text-muted-foreground">{t("Add a customer name to send a reminder.")}</span>}
            </div>}
          </div>}
          <Button type="button" variant="ghost" className="min-h-11" aria-label={t("Edit entry")} onClick={() => editEntry(entry)}><Pencil size={16}/>{t("Edit")}</Button>
        </article>)}</div>}
    </section>

    {settling && <div role="dialog" aria-modal="true" aria-labelledby="settlement-title" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <form onSubmit={savePayment} className="w-full max-w-md space-y-4 rounded-lg border border-border bg-card p-5 shadow-xl">
        <h2 id="settlement-title" className="text-xl font-semibold">{t("Record a payment")}</h2><p className="text-sm text-muted-foreground">{settling.description} · {t("Due")} {money(settling.amountDue)}</p>
        <div className="space-y-2"><Label htmlFor="settlement-amount">{t("Amount received")}</Label><Input id="settlement-amount" type="number" min="0.01" max={settling.amountDue} step="0.01" className="min-h-11 text-base" required value={settlementAmount} onChange={e => setSettlementAmount(e.target.value)}/></div>
        <div className="space-y-2"><Label htmlFor="settlement-date">{t("Payment date")}</Label><Input id="settlement-date" type="date" className="min-h-11 text-base" required value={settlementDate} onChange={e => setSettlementDate(e.target.value)}/></div>
        <div className="space-y-2"><Label htmlFor="settlement-method">{t("Payment method")}</Label><select id="settlement-method" className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-base" value={settlementMethod} onChange={e => setSettlementMethod(e.target.value as typeof settlementMethod)}>{["Cash","UPI","Card","Bank"].map(m => <option key={m}>{m}</option>)}</select></div>
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" className="min-h-11" onClick={() => setSettling(null)}>{t("Cancel")}</Button><Button type="submit" className="min-h-11" disabled={recordPayment.isPending}>{t("Save payment")}</Button></div>
      </form>
    </div>}
  </div>;
}
