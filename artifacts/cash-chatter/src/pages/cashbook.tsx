import { useState, useEffect, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { format } from "date-fns";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
} from "recharts";
import {
  useGetMe, useListStores, useListCategories, useListEntries, useGetDailySummary,
  useCreateEntry, useUpdateEntry, useDeleteEntry,
  getGetMeQueryKey, getListStoresQueryKey,
  getListEntriesQueryKey, getGetDailySummaryQueryKey, getListCategoriesQueryKey,
  useListBusinessEntries, getListBusinessEntriesQueryKey,
  useListPaymentQrOptions,
  EntryInputPaymentMethod,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useUpload } from "@workspace/object-storage-web";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";
import { Download, FileText, MessageCircle, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { trackEvent } from "@/lib/analytics";
import { recognizeReceipt } from "@/lib/receipt-ocr";
import { mapReceiptAmount } from "@/lib/receipt-entry-mapping";
import { ReceiptScanMascot } from "@/components/receipt-scan-mascot";
import { SummaryShareMenu } from "@/components/summary-share-menu";
import { msg, useI18n } from "@/i18n";
import { formatBalance } from "@/lib/document-output";
import { exportCashbookDayPdf } from "@/lib/pdf-exports";

type T = (key: string, vars?: Record<string, string | number | null | undefined>) => string;

/* ── Colour tokens ──────────────────────────────────────────────── */
const INVEST_COLOR = "#d97706";
const PROFIT_COLOR = "#16a34a";
const NET_COLOR    = "#2563eb";
const CASH_COLOR   = "#16a34a";
const UPI_COLOR    = "#6366f1";
const BANK_COLOR   = "#0ea5e9";
const PIE_COLORS   = [CASH_COLOR, UPI_COLOR, BANK_COLOR];
const DELETE_WARNING = msg("Are you sure you want to delete this entry? This cannot be undone");
const CALENDAR_START = new Date(1900, 0, 1);
const CALENDAR_END = new Date(2100, 11, 31);
const STORE_PICKER_DATE_KEY = "cashbook:store-picker-return-date";

const METHOD_STYLE: Record<string, { label: string; bg: string; text: string }> = {
  Cash: { label: msg("Cash"), bg: "#dcfce7", text: CASH_COLOR },
  UPI:  { label: msg("UPI"),  bg: "#e0e7ff", text: UPI_COLOR  },
  Bank: { label: msg("Bank"), bg: "#e0f2fe", text: BANK_COLOR },
};

/* ── Helpers ────────────────────────────────────────────────────── */
function fmt(n: number) {
  return n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function parseCashbookDate(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1900 || year > 2100) return null;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : null;
}

function parsePositiveId(value: string | null): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function readStorePickerReturnDate(): string | null {
  try {
    const date = sessionStorage.getItem(STORE_PICKER_DATE_KEY);
    return parseCashbookDate(date) ? date : null;
  } catch {
    return null;
  }
}

function getMutationErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message; // translated by caller via t()
  if (error && typeof error === "object" && "message" in error &&
      typeof error.message === "string" && error.message.trim()) {
    return error.message;
  }
  return msg("The server could not delete this entry. Please try again.");
}

function DeleteEntryConfirmation({
  open,
  pending,
  error,
  onOpenChange,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  pending: boolean;
  error: string | null;
  onOpenChange: (open: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-testid="dialog-delete-entry">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-serif text-2xl">{t("Delete entry?")}</AlertDialogTitle>
          <AlertDialogDescription data-testid="text-delete-entry-warning">{t(DELETE_WARNING)}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} onClick={onCancel}>{t("Cancel")}</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={onConfirm}
            data-testid="button-confirm-delete-entry"
          >
            {pending ? t("Deleting…") : t("Delete entry")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function imageUrlForBrowser(path: string): string {
  return path.startsWith("/objects/") ? `/api/storage${path}` : path;
}

function buildEntryText(t: T, entry: any, storeName: string, date: string) {
  const lines = [
    `Cash Chatter - ${storeName}`,
    t("Date: {date}", { date }),
    entry.voucherNumber ? t("Voucher: {voucher}", { voucher: entry.voucherNumber }) : null,
    `──────────────────`,
    `${entry.description}`,
    `${t("Outflows")} (${t("Cost / expenses")}) : ₹${fmt(entry.invest)}`,
    `${t("Inflows")} (${t("Income / money in")}) : ₹${fmt(entry.profit)}`,
    `${t("Profit")} : ₹${fmt(entry.profit - entry.invest)}`,
    `${t("Payment method")} : ${t(entry.paymentMethod)}`,
    entry.imageUrl ? `${t("Image")} : ${new URL(imageUrlForBrowser(entry.imageUrl), window.location.origin).href}` : null,
  ].filter(Boolean).join("\n");
  return lines;
}

function buildDayText(t: T, entries: any[], summary: any, storeName: string, date: string) {
  const header = [
    `Cash Chatter - ${storeName}`,
    t("Date: {date}", { date }),
    `──────────────────`,
  ].join("\n");
  const rows = entries.map((e, i) =>
    `${i + 1}. ${e.description}\n   ${t("Money in")}: ₹${fmt(e.profit)} | ${t("Money out")}: ₹${fmt(e.invest)} | ${t("Payment method")}: ${t(e.paymentMethod)}`
  ).join("\n");
  const footer = [
    `──────────────────`,
    `${t("Opening balance")}: ${formatBalance(summary?.openingBalance ?? 0, amount => `₹${fmt(amount)}`)}`,
    `${t("Income / money in")}: ₹${fmt(summary?.totalRevenue ?? 0)}`,
    `${t("Cost / expenses")}: ₹${fmt(summary?.totalInvest ?? 0)}`,
    `${t("Closing balance")}: ${formatBalance(summary?.closingBalance ?? 0, amount => `₹${fmt(amount)}`)}`,
    `${t("Entries")} : ${summary?.entryCount ?? 0}`,
  ].join("\n");
  return `${header}\n${rows}\n${footer}`;
}

async function shareOrCopy(
  t: T,
  text: string,
  toast: any,
  eventName: "entry_shared" | "day_summary_shared",
) {
  const brandedText = `${text.trim()}\n\n${t("Shared from Cash Chatter")}`;
  if (navigator.share) {
    try {
      await navigator.share({ text: brandedText });
      trackEvent(eventName, { method: "native_share" });
      return;
    } catch { /* user cancelled or native share unavailable */ }
  }
  try {
    await navigator.clipboard.writeText(brandedText);
    trackEvent(eventName, { method: "clipboard" });
    toast({ title: t("Copied to clipboard"), description: t("Paste anywhere to share.") });
  } catch {
    toast({ title: t("Share failed"), description: t("Could not share or copy."), variant: "destructive" });
  }
}

/* ── Main component ─────────────────────────────────────────────── */
export default function Cashbook() {
  const { t, number, date: formatDate, dateTime } = useI18n();
  const fmt = (n: number) => number(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const [, setLocation] = useLocation();
  const search = useSearch();
  const searchParams = new URLSearchParams(search);
  const linkedStoreId = parsePositiveId(searchParams.get("storeId"));
  const linkedDate = parseCashbookDate(searchParams.get("date"))
    ? searchParams.get("date")
    : null;
  const linkedEntryId = parsePositiveId(searchParams.get("entryId"));
  const linkedEdit = searchParams.get("edit") === "1";
  const linkedEntryKey = linkedStoreId && linkedDate && linkedEntryId
    ? `${linkedStoreId}:${linkedDate}:${linkedEntryId}`
    : null;
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [storeId, setStoreId] = useState<number | null>(null);
  const [storePickerReturnDate] = useState(readStorePickerReturnDate);
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return linkedDate ?? storePickerReturnDate ?? format(new Date(), "yyyy-MM-dd");
  });

  /* Dialog state */
  const [isEntryDialogOpen, setIsEntryDialogOpen]   = useState(false);
  const [viewEntry, setViewEntry]                   = useState<any>(null);
  const [editingEntry, setEditingEntry]             = useState<any>(null);
  const [deleteTarget, setDeleteTarget]             = useState<any>(null);
  const [deleteError, setDeleteError]               = useState<string | null>(null);
  const [isDatePickerOpen, setIsDatePickerOpen]     = useState(false);
  const [exportingDayPdf, setExportingDayPdf] = useState(false);
  const searchTransition = useRef({ value: search, id: 0 });
  const previousLinkedEntryKey = useRef(linkedEntryKey);
  const processedDeepLinkTransition = useRef<number | null>(null);
  const restoredStorePickerUrl = useRef(false);

  /* Form state */
  const [desc, setDesc]               = useState("");
  const [entryDate, setEntryDate]     = useState(selectedDate);
  const [invest, setInvest]           = useState("");
  const [profit, setProfit]           = useState("");
  const [taxPaid, setTaxPaid]         = useState("");
  const [paymentMethod, setPaymentMethod] = useState<EntryInputPaymentMethod>(EntryInputPaymentMethod.Cash);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [pendingImageUrl, setPendingImageUrl] = useState<string | null>(null);
  const [ocrStatus, setOcrStatus] = useState("");
  const [receiptMascotShy, setReceiptMascotShy] = useState(false);

  /* Image upload */
  const fileInputRef     = useRef<HTMLInputElement>(null);
  const receiptOcrInputRef = useRef<HTMLInputElement>(null);
  const rowFileInputRef  = useRef<HTMLInputElement>(null);
  const receiptMascotShyTimerRef = useRef<number | null>(null);
  const [rowUploadEntry, setRowUploadEntry] = useState<any>(null);

  useEffect(() => () => {
    if (receiptMascotShyTimerRef.current !== null) {
      window.clearTimeout(receiptMascotShyTimerRef.current);
    }
  }, []);

  const { uploadFile, isUploading } = useUpload({
    onError: (err) => toast({ title: t("Image upload failed"), description: err.message }),
  });

  /* ── Auth / store bootstrap ──────────────────────────────── */
  const { data: user, isError: isMeError } = useGetMe({
    query: { retry: false, queryKey: getGetMeQueryKey() },
  });
  useEffect(() => { if (isMeError) setLocation("/login"); }, [isMeError, setLocation]);

  const { data: stores, isLoading: isLoadingStores } = useListStores({
    query: { enabled: !!user, queryKey: getListStoresQueryKey() },
  });
  useEffect(() => {
    if (!storePickerReturnDate) return;
    try { sessionStorage.removeItem(STORE_PICKER_DATE_KEY); } catch { /* Storage may be unavailable. */ }
  }, [storePickerReturnDate]);

  useEffect(() => {
    if (!stores) return;
    const linkedStore = linkedStoreId == null ? undefined : stores.find((candidate) => candidate.id === linkedStoreId);
    if (linkedStore) {
      setStoreId(linkedStore.id);
      setSelectedStoreId(linkedStore.id);
      return;
    }
    if (storeId != null && stores.some((candidate) => candidate.id === storeId)) return;
    const savedStoreId = getSelectedStoreId();
    const savedStore = savedStoreId == null ? undefined : stores.find((candidate) => candidate.id === savedStoreId);
    if (savedStore) {
      setStoreId(savedStore.id);
      return;
    }
    setStoreId(null);
    if (!isLoadingStores) setLocation("/stores");
  }, [stores, isLoadingStores, linkedStoreId, storeId, search, setLocation]);

  useEffect(() => {
    if (searchTransition.current.value === search) return;
    searchTransition.current = { value: search, id: searchTransition.current.id + 1 };
    if (linkedDate) setSelectedDate(linkedDate);

    if (previousLinkedEntryKey.current !== linkedEntryKey) {
      previousLinkedEntryKey.current = linkedEntryKey;
      setViewEntry((current: any) => {
        if (!current) return null;
        const currentKey = current.storeId != null && current.date && current.id != null
          ? `${current.storeId}:${current.date}:${current.id}`
          : null;
        return currentKey === linkedEntryKey ? current : null;
      });
      setDeleteTarget(null);
      setDeleteError(null);
    }
  }, [search]);

  const store = stores?.find((s) => s.id === storeId);
  useEffect(() => {
    if (!storePickerReturnDate || !store || restoredStorePickerUrl.current) return;
    restoredStorePickerUrl.current = true;
    const params = new URLSearchParams(search);
    params.set("storeId", String(store.id));
    params.set("date", selectedDate);
    params.delete("entryId");
    setLocation(`/cashbook/classic?${params.toString()}`, { replace: true });
  }, [storePickerReturnDate, store?.id, selectedDate, search, setLocation]);

  const { data: categories } = useListCategories(storeId ?? 0, {
    query: { enabled: !!store && !!user, queryKey: getListCategoriesQueryKey(storeId ?? 0) },
  });
  const categoryNames = new Map((categories ?? []).map((category) => [category.id, category.name]));

  /* ── Queries ─────────────────────────────────────────────── */
  const { data: entries, isLoading: isLoadingEntries } = useListEntries(
    { storeId: store?.id ?? 0, date: selectedDate },
    { query: { enabled: !!store, queryKey: getListEntriesQueryKey({ storeId: store?.id ?? 0, date: selectedDate }) } }
  );
  const businessEntryParams = { storeId: store?.id ?? 0, startDate: selectedDate, endDate: selectedDate };
  const { data: businessEntries } = useListBusinessEntries(businessEntryParams, {
    query: { enabled: !!store, queryKey: getListBusinessEntriesQueryKey(businessEntryParams) },
  });
  const businessEntryById = new Map((businessEntries ?? []).map(entry => [entry.id, entry]));
  const { data: paymentQrOptions } = useListPaymentQrOptions();
  const savedUpi = paymentQrOptions?.find(option => option.kind === "upi");
  const shareCreditReminder = (entry: { amountDue: number; currency: string; party?: string | null; description: string }) => {
    if (!savedUpi || !entry.party || entry.amountDue <= 0) {
      toast({ title: !savedUpi ? t("Save a UPI ID in Settings first.") : t("Add a customer name to send a reminder."), variant: "destructive" });
      return;
    }
    const due = new Intl.NumberFormat("en-IN", { style: "currency", currency: entry.currency }).format(entry.amountDue);
    const message = t(
      "Hello {name}, your amount due of {amount} for {description} at {shop} is pending. You can pay using UPI ID {upi}. Thank you.",
      { name: entry.party, amount: due, description: entry.description, shop: store?.name ?? "", upi: savedUpi.value },
    );
    const link = document.createElement("a");
    link.href = `https://wa.me/?text=${encodeURIComponent(message)}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const { data: summary, isLoading: isLoadingSummary } = useGetDailySummary(
    { storeId: store?.id ?? 0, date: selectedDate },
    { query: { enabled: !!store, queryKey: getGetDailySummaryQueryKey({ storeId: store?.id ?? 0, date: selectedDate }) } }
  );

  useEffect(() => {
    if (!linkedEntryId || !linkedStoreId || !linkedDate || store?.id !== linkedStoreId ||
        selectedDate !== linkedDate || isLoadingEntries || !entries) return;
    const transitionId = searchTransition.current.id;
    if (processedDeepLinkTransition.current === transitionId) return;
    processedDeepLinkTransition.current = transitionId;
    const target = entries.find((entry) => entry.id === linkedEntryId);
    if (target) {
      if (linkedEdit) {
        handleOpenEditEntry(target);
        const params = new URLSearchParams(search);
        params.delete("entryId");
        params.delete("edit");
        setLocation(`/cashbook?${params.toString()}`, { replace: true });
      } else {
        setViewEntry(target);
      }
    }
  }, [search, linkedEntryId, linkedStoreId, linkedDate, linkedEdit, store?.id, selectedDate, isLoadingEntries, entries, setLocation]);

  /* ── Mutations ───────────────────────────────────────────── */
  const createEntry = useCreateEntry();
  const updateEntry = useUpdateEntry();
  const deleteEntry = useDeleteEntry();

  const invalidate = () => {
    const affectedQueryPrefixes = [
      "/api/entries",
      "/api/analytics/",
      "/api/reports/",
      "/api/ledger/",
      "/api/invoices",
      "/api/audit/",
      "/dashboard/",
    ];
    queryClient.invalidateQueries({
      predicate: ({ queryKey }) => {
        const endpoint = queryKey[0];
        return typeof endpoint === "string" && affectedQueryPrefixes.some((prefix) =>
          prefix.endsWith("/") ? endpoint.startsWith(prefix) : endpoint === prefix || endpoint.startsWith(`${prefix}/`)
        );
      },
    });
  };

  /* ── Dialog helpers ──────────────────────────────────────── */
  const handleOpenNewEntry = () => {
    setEditingEntry(null);
    setDesc(""); setInvest(""); setProfit(""); setTaxPaid("");
    setEntryDate(selectedDate);
    setOcrStatus("");
    setPaymentMethod(EntryInputPaymentMethod.Cash);
    setCategoryId(null);
    setPendingImageUrl(null);
    setIsEntryDialogOpen(true);
  };

  const triggerReceiptMascotShy = () => {
    setReceiptMascotShy(true);
    if (receiptMascotShyTimerRef.current !== null) {
      window.clearTimeout(receiptMascotShyTimerRef.current);
    }
    receiptMascotShyTimerRef.current = window.setTimeout(() => {
      setReceiptMascotShy(false);
      receiptMascotShyTimerRef.current = null;
    }, 1000);
  };

  const handleStartReceiptScan = () => {
    handleOpenNewEntry();
    triggerReceiptMascotShy();
    receiptOcrInputRef.current?.click();
  };

  const handleScanEntryReceipt = () => {
    triggerReceiptMascotShy();
    receiptOcrInputRef.current?.click();
  };

  const handleChangeStore = () => {
    try { sessionStorage.setItem(STORE_PICKER_DATE_KEY, selectedDate); } catch { /* Storage may be unavailable. */ }
    setLocation("/stores");
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (typeof event.key !== "string" || event.key.toLowerCase() !== "n" || event.ctrlKey || event.metaKey || event.altKey ||
          isEntryDialogOpen || target?.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) return;
      event.preventDefault();
      handleOpenNewEntry();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isEntryDialogOpen]);

  function handleOpenEditEntry(entry: any) {
    setViewEntry(null);
    setEditingEntry(entry);
    setDesc(entry.description);
    setEntryDate(entry.date);
    setOcrStatus("");
    setInvest(entry.invest.toString());
    setProfit(entry.profit.toString());
    setTaxPaid(entry.taxPaid == null ? "" : String(entry.taxPaid));
    setPaymentMethod(entry.paymentMethod);
    setCategoryId(entry.categoryId ?? null);
    setPendingImageUrl(entry.imageUrl ?? null);
    setIsEntryDialogOpen(true);
  }

  /* ── Image helpers ───────────────────────────────────────── */
  const normaliseObjectPath = (objectPath: string) => {
    const suffix = objectPath.startsWith("/objects")
      ? objectPath.slice("/objects".length)
      : objectPath;
    return `/objects${suffix}`;
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const result = await uploadFile(file);
    if (result) {
      setPendingImageUrl(normaliseObjectPath(result.objectPath));
      trackEvent("receipt_photo_uploaded", { context: "entry_form" });
      toast({ title: t("Photo attached") });
    }
    e.target.value = "";
  };

  const handleReceiptScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 8 * 1024 * 1024) {
      setOcrStatus(t("Choose an image smaller than 8 MB. You can still enter the details manually."));
      e.target.value = "";
      return;
    }
    setOcrStatus(`${t("Reading receipt on this device…")} 0%`);
    const uploadPromise = uploadFile(file)
      .then(result => {
        if (!result) return false;
        setPendingImageUrl(normaliseObjectPath(result.objectPath));
        trackEvent("receipt_photo_uploaded", { context: "receipt_ocr" });
        return true;
      })
      .catch(() => false);

    let fields: Awaited<ReturnType<typeof recognizeReceipt>> | null = null;
    let scanError = "";
    try {
      fields = await recognizeReceipt(file, progress => {
        setOcrStatus(`${t("Reading receipt on this device…")} ${number(Math.round(progress * 100))}%`);
      });
    } catch (error) {
      scanError = error instanceof Error ? t(error.message) : t("Receipt could not be read.");
    }

    const photoAttached = await uploadPromise;
    if (!fields) {
      setOcrStatus(
        `${photoAttached ? t("Receipt photo attached. ") : t("Receipt photo could not be attached. ")}` +
        `${scanError || t("No receipt details could be read.")} ${t("Fill in the fields manually; nothing has been saved yet.")}`,
      );
      e.target.value = "";
      return;
    }

    const mappedAmount = fields.amount === undefined
      ? undefined
      : mapReceiptAmount(fields.direction, fields.amount);
    const isIncome = mappedAmount?.isIncome ?? false;
    if (fields.amount !== undefined) {
      setInvest(mappedAmount!.invest.toFixed(2));
      setProfit(mappedAmount!.profit.toFixed(2));
      const validTax = !isIncome && fields.taxPaid !== undefined && fields.taxPaid <= fields.amount;
      setTaxPaid(validTax ? fields.taxPaid!.toFixed(2) : "");
    }
    if (fields.paymentMethod) {
      setPaymentMethod(fields.paymentMethod as EntryInputPaymentMethod);
    }
    let categoryMatched = false;
    if (fields.categoryName) {
      const normalizedCategory = fields.categoryName.trim().toLocaleLowerCase();
      const matchingCategory = categories?.find(category =>
        category.id != null && category.name.trim().toLocaleLowerCase() === normalizedCategory
      );
      if (matchingCategory?.id != null) {
        setCategoryId(matchingCategory.id);
        categoryMatched = true;
      }
    }
    if (fields.date) setEntryDate(fields.date);
    if (fields.description) setDesc(fields.description);

    const found = [
      fields.description && t("description"),
      fields.amount !== undefined && t("total amount"),
      fields.date && t("date"),
      fields.paymentMethod && t("payment method"),
      fields.amount !== undefined && !isIncome && fields.taxPaid !== undefined && fields.taxPaid <= fields.amount && "GST",
      categoryMatched && t("category"),
    ].filter(Boolean).join(", ");
    const amountNote = fields.amount === undefined
      ? ""
      : isIncome
        ? t("The amount looks like money received and is in Income.")
        : t("The amount is in Cost by default; move it to Income if this was money received.");
    setOcrStatus(
      `${photoAttached ? t("Receipt photo attached. ") : t("Receipt photo could not be attached. ")}` +
      `${t("Read: {found}.", { found: found || t("some receipt text") })} ${amountNote} ` +
      `${fields.categoryName && !categoryMatched ? t("No matching category was found; choose one if needed. ") : ""}` +
      t("Review and edit the fields before saving; nothing has been saved yet."),
    );
    e.target.value = "";
  };

  /* Quick-attach photo from the row menu (without entering full edit) */
  const handleRowImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !rowUploadEntry) return;
    const result = await uploadFile(file);
    if (result) {
      const url = normaliseObjectPath(result.objectPath);
      updateEntry.mutate(
        {
          entryId: rowUploadEntry.id,
          data: {
            description: rowUploadEntry.description,
            invest: rowUploadEntry.invest,
            profit: rowUploadEntry.profit,
            paymentMethod: rowUploadEntry.paymentMethod,
            categoryId: rowUploadEntry.categoryId ?? null,
            imageUrl: url,
          },
        },
        { onSuccess: () => {
          invalidate();
          trackEvent("receipt_photo_attached", { context: "entry_row" });
          toast({ title: t("Photo saved") });
        } }
      );
    }
    e.target.value = "";
    setRowUploadEntry(null);
  };

  /* ── Form submit ─────────────────────────────────────────── */
  const handleSaveEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeId || !desc || !/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) return;
    const investNum = parseFloat(invest) || 0;
    const profitNum = parseFloat(profit) || 0;
    const paid = taxPaid.trim() === "" ? null : Number(taxPaid);
    if (paid !== null && (!Number.isFinite(paid) || paid < 0 || paid > investNum)) {
      toast({ title: t("Check GST paid"), description: t("GST paid must be included in Cost and cannot exceed it."), variant: "destructive" });
      return;
    }
    const onSuccess = () => {
      invalidate();
      trackEvent(editingEntry ? "entry_updated" : "entry_created", {
        has_receipt_photo: Boolean(pendingImageUrl),
      });
      setIsEntryDialogOpen(false);
      if (!editingEntry && entryDate !== selectedDate) navigateToDate(entryDate);
    };

    if (editingEntry) {
      updateEntry.mutate(
        { entryId: editingEntry.id, data: { description: desc, date: entryDate, invest: investNum, profit: profitNum, taxPaid: paid, paymentMethod, categoryId, imageUrl: pendingImageUrl } },
        { onSuccess, onError: () => toast({ title: t("Could not save entry"), description: t("Please check the amounts and try again."), variant: "destructive" }) }
      );
    } else {
      createEntry.mutate(
        { data: { storeId, description: desc, invest: investNum, profit: profitNum, taxPaid: paid, paymentMethod, categoryId, date: entryDate, imageUrl: pendingImageUrl } },
        { onSuccess, onError: () => toast({ title: t("Could not add entry"), description: t("Please check the amounts and try again."), variant: "destructive" }) }
      );
    }
  };

  const handleEntryFormKeyDown = (event: React.KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    if (!(target instanceof HTMLInputElement || target.getAttribute("role") === "combobox")) return;
    if (target instanceof HTMLInputElement && ["file", "submit", "button", "checkbox", "radio"].includes(target.type)) return;
    const fields = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([type="file"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]), [role="combobox"]',
    )).filter(field => !field.hasAttribute("disabled") && field.getAttribute("aria-disabled") !== "true" && field.tabIndex >= 0);
    const index = fields.indexOf(target);
    if (index < 0) return;
    event.preventDefault();
    const next = fields[index + 1];
    if (next) next.focus();
    else event.currentTarget.requestSubmit();
  };

  const handleOpenDelete = (entry: any) => {
    if (deleteEntry.isPending) return;
    setDeleteError(null);
    setDeleteTarget(entry);
  };

  const handleDeleteEntry = () => {
    if (!deleteTarget || deleteEntry.isPending) return;
    const target = deleteTarget;
    deleteEntry.mutate(
      { entryId: target.id },
      {
        onSuccess: () => {
          invalidate();
          trackEvent("entry_deleted");
          setDeleteTarget((current: any) => current?.id === target.id ? null : current);
          setViewEntry((current: any) => current?.id === target.id ? null : current);
          toast({ title: t("Entry deleted") });
        },
        onError: (error) => {
          const message = t(getMutationErrorMessage(error));
          setDeleteError(message);
          toast({ title: t("Could not delete entry"), description: message, variant: "destructive" });
        },
      },
    );
  };

  const changeDate = (offset: number) => {
    const d = parseCashbookDate(selectedDate) ?? new Date();
    d.setDate(d.getDate() + offset);
    navigateToDate(format(d, "yyyy-MM-dd"));
  };

  const navigateToDate = (date: string) => {
    if (!parseCashbookDate(date)) return;
    setSelectedDate(date);
    if (!store) return;
    const params = new URLSearchParams(search);
    params.set("storeId", String(store.id));
    params.set("date", date);
    params.delete("entryId");
    setLocation(`/cashbook/classic?${params.toString()}`);
  };

  /* ── Chart data ──────────────────────────────────────────── */
  const barData = [
    { name: t("Outflows"), amount: summary?.totalInvest ?? 0, fill: INVEST_COLOR },
    { name: t("Inflows"), amount: summary?.totalRevenue ?? 0, fill: PROFIT_COLOR },
    { name: t("Profit"), amount: summary?.totalProfit ?? 0, fill: NET_COLOR },
  ];
  const pieData = [
    { name: t("Cash"), value: summary?.byCash ?? 0 },
    { name: t("UPI"),  value: summary?.byUpi  ?? 0 },
    { name: t("Bank"), value: summary?.byBank ?? 0 },
  ].filter((d) => d.value > 0);
  const hasChartData = (summary?.entryCount ?? 0) > 0;

  const formattedDate = formatDate(parseCashbookDate(selectedDate) ?? new Date());

  const exportDayPdf = async () => {
    if (!store || !summary) return;
    setExportingDayPdf(true);
    try {
      await exportCashbookDayPdf({
        periodLabel: formattedDate,
        pdfPeriodLabel: formattedDate,
        storeName: store.name,
        storeAddress: store.address ?? undefined,
        storeContact: store.contact ?? undefined,
        logoUrl: store.logoPath?.startsWith("/objects/")
          ? `/api/storage${store.logoPath}` : store.logoPath ?? undefined,
        openingBalance: summary.openingBalance,
        closingBalance: summary.closingBalance,
        entries: (entries ?? []).map(entry => ({
          date: entry.date,
          description: entry.description,
          amount: entry.total,
          invest: entry.invest,
          revenue: entry.profit,
          profit: entry.profit - entry.invest,
          category: categoryNames.get(entry.categoryId) ?? t("Uncategorized"),
          paymentMethod: entry.paymentMethod,
        })),
      });
    } catch (error) {
      toast({
        title: error instanceof Error ? t(error.message) : t("Could not export the report."),
        variant: "destructive",
      });
    } finally {
      setExportingDayPdf(false);
    }
  };

  if (!storeId) return null;

  return (
    <div className="min-h-[100dvh] bg-background w-full font-sans">

      {/* Hidden file inputs */}
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImagePick} />
      <input ref={receiptOcrInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleReceiptScan} />
      <input ref={rowFileInputRef} type="file" accept="image/*" className="hidden" onChange={handleRowImagePick} />

      {/* ── Header ──────────────────────────────────────────── */}
      <header className="sticky top-[calc(4rem+env(safe-area-inset-top))] md:top-[62px] z-20 bg-card border-b-2 border-primary px-4 md:px-10 py-3 flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h1 className="text-3xl md:text-4xl font-serif leading-tight">{store?.name ?? t("Cash Book")}</h1>
          <div className="flex items-center gap-3 mt-0.5">
            <button onClick={handleChangeStore} className="text-[11px] font-sans text-muted-foreground hover:text-primary underline decoration-dashed">{t("Change Store")}</button>
            <span className="text-muted-foreground text-[11px]">·</span>
            <button onClick={() => setLocation("/analytics")} className="text-[11px] font-sans underline decoration-dashed" style={{ color: NET_COLOR }}>{t("Monthly / Yearly / FY")}</button>
          </div>
        </div>

        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:items-center">
          <button type="button" aria-label={t("Previous day")} onClick={() => changeDate(-1)} className="size-11 md:size-8 flex items-center justify-center hover:bg-secondary transition-colors font-sans text-base border border-border">←</button>
          <Popover open={isDatePickerOpen} onOpenChange={setIsDatePickerOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={t("Choose date, {date}", { date: formattedDate })}
                data-testid="button-cashbook-date"
                className="font-mono text-sm md:text-base border-b border-dashed border-primary pb-0.5 px-1 min-w-[110px] text-center hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {formattedDate}
              </button>
            </PopoverTrigger>
            <PopoverContent align="center" className="w-auto p-0" data-testid="popover-cashbook-calendar">
              <Calendar
                mode="single"
                selected={parseCashbookDate(selectedDate) ?? undefined}
                onSelect={(date) => {
                  if (!date) return;
                  navigateToDate(format(date, "yyyy-MM-dd"));
                  setIsDatePickerOpen(false);
                }}
                captionLayout="dropdown"
                startMonth={CALENDAR_START}
                endMonth={CALENDAR_END}
                initialFocus
              />
            </PopoverContent>
          </Popover>
          <button type="button" aria-label={t("Next day")} onClick={() => changeDate(1)} className="size-11 md:size-8 flex items-center justify-center hover:bg-secondary transition-colors font-sans text-base border border-border">→</button>
        </div>

        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:items-center">
          <SummaryShareMenu
            triggerLabel={t("Share Day")}
            summaryTitle={t("Daily cashbook summary")}
            storeName={store?.name ?? t("Store")}
            periodLabel={formattedDate}
            text={buildDayText(t, entries ?? [], summary, store?.name ?? t("Store"), formattedDate)}
            filename={`cash-chatter-day-${selectedDate}-summary.png`}
            eventName="day_summary_shared"
            testId="menu-share-day-summary"
            disabled={!store || isLoadingEntries || isLoadingSummary || !summary}
            metrics={[
              { label: t("Entries"), value: number(summary?.entryCount ?? entries?.length ?? 0) },
              { label: t("Opening balance"), value: formatBalance(summary?.openingBalance ?? 0, amount => `₹${fmt(amount)}`) },
              { label: t("Income / money in"), value: `₹${fmt(summary?.totalRevenue ?? 0)}` },
              { label: t("Cost / expenses"), value: `₹${fmt(summary?.totalInvest ?? 0)}` },
              { label: t("Closing balance"), value: formatBalance(summary?.closingBalance ?? 0, amount => `₹${fmt(amount)}`) },
            ]}
            columns={[t("Money in"), t("Money out")]}
            rowHeaderLabel={t("Description")}
            rows={(entries ?? []).map(entry => ({
              label: entry.description,
              values: [`₹${fmt(entry.profit)}`, `₹${fmt(entry.invest)}`],
            }))}
            triggerClassName="w-full justify-center whitespace-nowrap px-2 text-xs sm:w-auto sm:px-3 sm:text-sm"
          />
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full justify-center gap-2 whitespace-nowrap px-2 text-xs sm:w-auto sm:px-3 sm:text-sm"
            data-testid="button-export-day-pdf"
            onClick={() => void exportDayPdf()}
            disabled={!store || !summary || exportingDayPdf}
          >
            <Download size={15}/>
            <span>{exportingDayPdf ? t("Preparing…") : t("PDF")}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleStartReceiptScan}
            aria-label={t("Scan receipt and start a new entry")}
            data-testid="button-start-receipt-scan"
            className="min-h-11 w-full min-w-0 justify-center gap-1.5 whitespace-nowrap px-2 text-xs sm:w-auto sm:px-3 sm:text-sm"
          >
            <ScanLine size={14} className="shrink-0" />
            <span>{t("Scan")}</span>
          </Button>
          <span className="hidden sm:flex"><ReceiptScanMascot size="header" shy={receiptMascotShy} /></span>
        </div>
      </header>

      {/* ── Main layout ──────────────────────────────────────── */}
      <div className="w-full max-w-none mx-auto px-0 md:px-2 py-0 md:py-6 flex flex-col lg:flex-row gap-6">

        {/* ── LEFT: Analytics ────────────────────────────────── */}
        <aside className="lg:w-72 xl:w-80 shrink-0 flex flex-col gap-0 md:gap-4">
          {/* Stat cards */}
          <div className="grid grid-cols-2 lg:grid-cols-1 border-b-2 lg:border-b-0 border-border">
            {[
              { label: msg("Cost / Expenses"), value: summary?.totalInvest ?? 0, color: INVEST_COLOR, bg: "#fffbeb" },
              { label: msg("Income / Money In"), value: summary?.totalRevenue ?? 0, color: PROFIT_COLOR, bg: "#f0fdf4" },
              { label: msg("Profit"), value: summary?.totalProfit ?? 0, color: NET_COLOR, bg: "#eff6ff" },
              { label: msg("Closing Balance"), value: summary?.closingBalance ?? 0, color: NET_COLOR, bg: "#eff6ff" },
            ].map((card) => (
              <div key={card.label} className="p-4 border-r lg:border-r-0 lg:border-b border-border last:border-r-0" style={{ backgroundColor: card.bg }}>
                <p className="font-sans text-[9px] uppercase tracking-widest mb-1 text-muted-foreground">{t(card.label)}</p>
                <p className="font-mono text-lg font-bold leading-tight" style={{ color: card.color }}>₹{fmt(card.value)}</p>
              </div>
            ))}
          </div>
          <p className="border-b border-border bg-card px-4 py-3 text-xs leading-relaxed text-muted-foreground">{t("Inflows")} = {t("Money received")}; {t("Outflows")} = {t("Money paid out")}.</p>

          {/* By method */}
          <div className="bg-card border-b-2 lg:border-2 border-border p-4">
            <p className="font-sans text-[10px] uppercase tracking-widest text-muted-foreground mb-3">{t("By Method")}</p>
            {[
              { label: msg("Cash"),          value: summary?.byCash ?? 0, color: CASH_COLOR },
              { label: msg("UPI / PhonePe"), value: summary?.byUpi  ?? 0, color: UPI_COLOR  },
              { label: msg("Bank Transfer"), value: summary?.byBank ?? 0, color: BANK_COLOR },
            ].map((row) => (
              <div key={row.label} className="flex justify-between items-center py-2 border-b border-border last:border-b-0">
                <span className="font-sans text-xs font-medium" style={{ color: row.color }}>{t(row.label)}</span>
                <span className="font-mono text-sm font-semibold" style={{ color: row.color }}>₹{fmt(row.value)}</span>
              </div>
            ))}
            <div className="flex justify-between items-center pt-3 mt-1 border-t-2 border-primary">
              <span className="font-sans text-xs uppercase tracking-wider text-muted-foreground">{t("Entries")}</span>
              <span className="font-mono text-sm font-bold">{summary?.entryCount ?? 0}</span>
            </div>
          </div>

          {/* Bar chart */}
          <div className="bg-card border-b-2 lg:border-2 border-border p-4">
            <p className="font-sans text-[10px] uppercase tracking-widest text-muted-foreground mb-3">{t("Outflows")} / {t("Inflows")} / {t("Profit")}</p>
            {hasChartData ? (
              <ResponsiveContainer width="100%" height={160}>
                <BarChart data={barData} barCategoryGap="30%">
                  <XAxis dataKey="name" tick={{ fontFamily: "DM Sans", fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontFamily: "IBM Plex Mono", fontSize: 9 }} axisLine={false} tickLine={false} width={56} tickFormatter={(v) => `₹${v}`} />
                  <Tooltip formatter={(val: number) => [`₹${fmt(val)}`, ""]} contentStyle={{ fontFamily: "DM Sans", fontSize: 11, border: "1px solid hsl(var(--border))", borderRadius: 0, background: "hsl(var(--card))" }} cursor={{ fill: "rgba(0,0,0,0.04)" }} />
                  <Bar dataKey="amount" radius={0}>
                    {barData.map((entry, i) => <Cell key={i} fill={entry.fill} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[160px] flex items-center justify-center">
                <p className="font-sans text-xs text-muted-foreground">{t("No data for this date")}</p>
              </div>
            )}
          </div>

          {/* Pie chart */}
          <div className="bg-card border-b-2 lg:border-2 border-border p-4">
            <p className="font-sans text-[10px] uppercase tracking-widest text-muted-foreground mb-3">{t("Payment Breakdown")}</p>
            {hasChartData && pieData.length > 0 ? (
              <ResponsiveContainer width="100%" height={180}>
                <PieChart>
                  <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={65} innerRadius={35} paddingAngle={2}>
                    {pieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                  </Pie>
                  <Legend iconType="square" iconSize={8} wrapperStyle={{ fontFamily: "DM Sans", fontSize: 10 }} />
                  <Tooltip formatter={(val: number) => [`₹${fmt(val)}`, ""]} contentStyle={{ fontFamily: "DM Sans", fontSize: 11, border: "1px solid hsl(var(--border))", borderRadius: 0, background: "hsl(var(--card))" }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[180px] flex items-center justify-center">
                <p className="font-sans text-xs text-muted-foreground">{t("No data for this date")}</p>
              </div>
            )}
          </div>
        </aside>

        {/* ── RIGHT: Ledger ───────────────────────────────────── */}
        <div className="flex-1 min-w-0">
          <div className="border-2 border-border bg-card">
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left border-collapse min-w-[480px]">
                <thead>
                  <tr className="border-b-2 border-primary bg-secondary/40">
                    <th className="font-sans text-[10px] uppercase tracking-widest py-3 px-4">{t("Description")}</th>
                    <th className="font-sans text-[10px] uppercase tracking-widest py-3 px-4 text-right" style={{ color: INVEST_COLOR }}>{t("Outflows")}</th>
                    <th className="font-sans text-[10px] uppercase tracking-widest py-3 px-4 text-right" style={{ color: PROFIT_COLOR }}>{t("Inflows")}</th>
                    <th className="font-sans text-[10px] uppercase tracking-widest py-3 px-4 text-right" style={{ color: NET_COLOR }}>{t("Profit")}</th>
                    <th className="font-sans text-[10px] uppercase tracking-widest py-3 px-4 text-center">{t("Payment method")}</th>
                    <th className="text-[10px] uppercase tracking-widest py-3 px-4">{t("Category")}</th>
                    <th className="font-sans text-[10px] uppercase tracking-widest py-3 px-4 text-center w-14">{t("Photo")}</th>
                    <th className="w-10"></th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingEntries ? (
                    <tr><td colSpan={7} className="text-center py-12 text-muted-foreground text-sm">{t("Loading...")}</td></tr>
                  ) : entries?.length === 0 ? (
                    <tr><td colSpan={7} className="text-center py-20 text-muted-foreground text-lg">{t("No entries for this date.")}</td></tr>
                  ) : (
                    entries?.map((entry) => {
                      const ms = METHOD_STYLE[entry.paymentMethod] ?? METHOD_STYLE.Cash;
                      const business = businessEntryById.get(entry.id);
                      return (
                        <tr key={entry.id} className="border-b border-border hover:bg-secondary/20 transition-colors group">
                          <td className="py-3 px-4 font-sans text-base max-w-[160px] break-words">
                            <span className="block">{entry.description}</span>
                            <span className="mt-1 block font-mono text-[10px] text-muted-foreground">{formatDate(entry.date)}</span>
                            <span className="block text-[10px] text-muted-foreground">{t("Updated {date}", { date: formatDate(entry.updatedAt) })}</span>
                          </td>
                          <td className="py-3 px-4 font-mono text-right text-sm font-medium" style={{ color: INVEST_COLOR }}>
                            {entry.invest > 0 ? `₹${fmt(entry.invest)}` : <span className="text-muted-foreground">—</span>}
                          </td>
                          <td className="py-3 px-4 font-mono text-right text-sm font-medium" style={{ color: PROFIT_COLOR }}>
                            {entry.profit > 0 ? `₹${fmt(entry.profit)}` : <span className="text-muted-foreground">—</span>}
                          </td>
                          <td className="py-3 px-4 font-mono text-right text-sm" style={{ color: NET_COLOR }}>₹{fmt(entry.profit - entry.invest)}</td>
                          <td className="py-3 px-4 text-center">
                            {business && business.amountDue > 0
                              ? <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-semibold text-amber-900">{t("Udhaar")}</span>
                              : <span className="inline-block px-2 py-0.5 text-[9px] uppercase font-sans tracking-wider font-semibold" style={{ backgroundColor: ms.bg, color: ms.text }}>{t(ms.label)}</span>}
                          </td>
                          <td className="py-3 px-4 text-xs">{categoryNames.get(entry.categoryId) ?? t("Uncategorized")}</td>

                          {/* ── Photo cell ── */}
                          <td className="py-3 px-4 text-center">
                            {entry.imageUrl ? (
                              <button onClick={() => setViewEntry(entry)} className="group/img relative block mx-auto">
                                <img
                                  src={imageUrlForBrowser(entry.imageUrl)}
                                  alt={t("receipt")}
                                  className="w-9 h-9 object-cover border border-border hover:opacity-75 transition-opacity"
                                />
                                <span className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/img:opacity-100 bg-black/30 text-white font-sans text-[8px]">{t("View")}</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => { setRowUploadEntry(entry); rowFileInputRef.current?.click(); }}
                                className="size-11 md:size-9 border border-dashed border-border flex items-center justify-center mx-auto hover:bg-secondary transition-colors text-muted-foreground"
                                title={t("Attach photo")}
                              >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
                                  <circle cx="12" cy="13" r="4"/>
                                </svg>
                              </button>
                            )}
                          </td>

                          {/* ── 3-dot action menu ── */}
                          <td className="py-3 px-2">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button aria-label={t("Actions for {name}", { name: entry.description })} data-testid={`button-entry-actions-${entry.id}`} className="size-11 md:size-7 flex items-center justify-center rounded-none border border-transparent hover:border-border hover:bg-secondary transition-colors font-bold text-muted-foreground text-base">
                                  ⋮
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="rounded-none font-sans text-sm w-44">
                                {/* View */}
                                <DropdownMenuItem onClick={() => setViewEntry(entry)} className="gap-2 cursor-pointer">
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                                  {t("View Entry")}
                                </DropdownMenuItem>

                                {/* Edit */}
                                <DropdownMenuItem onClick={() => handleOpenEditEntry(entry)} className="gap-2 cursor-pointer">
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                                  {t("Edit Entry")}
                                </DropdownMenuItem>
                                {business && business.amountDue > 0 && business.type === "income" && (
                                  <DropdownMenuItem onClick={() => shareCreditReminder(business)} className="gap-2 cursor-pointer" data-testid={`menu-credit-reminder-${entry.id}`}>
                                    <MessageCircle size={13} aria-hidden="true" />
                                    {t("Send WhatsApp reminder")}
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  onClick={() => setLocation(`/invoices?entryId=${entry.id}&storeId=${entry.storeId}&date=${entry.date}`)}
                                  aria-label={t("Generate bill for {name}", { name: entry.description })}
                                  data-testid={`menu-generate-bill-${entry.id}`}
                                  className="gap-2 cursor-pointer"
                                >
                                  <FileText size={13} strokeWidth={2} aria-hidden="true" />
                                  {t("Generate Bill")}
                                </DropdownMenuItem>

                                {/* Attach / Change Photo */}
                                <DropdownMenuItem
                                  onClick={() => { setRowUploadEntry(entry); rowFileInputRef.current?.click(); }}
                                  className="gap-2 cursor-pointer"
                                >
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                                  {entry.imageUrl ? t("Change Photo") : t("Attach Photo")}
                                </DropdownMenuItem>

                                <DropdownMenuSeparator />

                                {/* Share entry */}
                                <DropdownMenuItem
                                  onClick={() => shareOrCopy(t, buildEntryText(t, entry, store?.name ?? t("Store"), formattedDate), toast, "entry_shared")}
                                  className="gap-2 cursor-pointer"
                                >
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
                                  {t("Share Entry")}
                                </DropdownMenuItem>

                                <DropdownMenuSeparator />

                                {/* Delete */}
                                <DropdownMenuItem
                                  onClick={() => handleOpenDelete(entry)}
                                  disabled={deleteEntry.isPending}
                                  data-testid={`menu-delete-entry-${entry.id}`}
                                  className="gap-2 cursor-pointer text-destructive focus:text-destructive focus:bg-destructive/10"
                                >
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                                  {t("Delete Entry")}
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {hasChartData && (
                  <tfoot>
                    <tr className="border-t-2 border-primary bg-secondary/30">
                      <td className="py-3 px-4 font-sans text-xs uppercase tracking-wider font-semibold text-muted-foreground">{t("Day Total")}</td>
                      <td className="py-3 px-4 font-mono text-right text-sm font-bold" style={{ color: INVEST_COLOR }}>₹{fmt(summary?.totalInvest ?? 0)}</td>
                      <td className="py-3 px-4 font-mono text-right text-sm font-bold" style={{ color: PROFIT_COLOR }}>₹{fmt(summary?.totalRevenue ?? 0)}</td>
                      <td className="py-3 px-4 font-mono text-right text-sm font-bold" style={{ color: NET_COLOR }}>₹{fmt(summary?.totalProfit ?? 0)}</td>
                      <td colSpan={3}></td><td></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <div className="space-y-2 p-2 md:hidden" data-testid="list-cashbook-entry-cards">
              {isLoadingEntries ? (
                <div className="space-y-2 p-3" aria-label={t("Loading entries")}><div className="h-16 animate-pulse bg-secondary"/><div className="h-16 animate-pulse bg-secondary"/></div>
              ) : entries?.length === 0 ? (
                <div className="px-3 py-12 text-center text-sm text-muted-foreground">{t("No entries for this date.")}</div>
              ) : entries?.map(entry => {
                const business = businessEntryById.get(entry.id);
                const currency = business?.currency ?? "INR";
                const shownAmount = business?.totalAmount ?? entry.total;
                const amountText = new Intl.NumberFormat(undefined, { style: "currency", currency }).format(shownAmount);
                const isIncome = business ? business.type === "income" : entry.profit > 0;
                return (
                  <article key={entry.id} data-testid={`card-cashbook-entry-${entry.id}`} className="min-w-0 border border-border bg-background p-3">
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-semibold">{entry.description}</h3>
                        {business && business.amountDue > 0 && <span className="mt-1 inline-flex max-w-full whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{t("Unpaid")}: {new Intl.NumberFormat(undefined, { style: "currency", currency }).format(business.amountDue)}</span>}
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="numeric whitespace-nowrap font-bold">{amountText}</p>
                        <p className={`text-xs font-medium ${isIncome ? "text-profit" : "text-invest"}`}>{t(isIncome ? "Money In" : "Money Out")}</p>
                      </div>
                    </div>
                    <div className="mt-2 flex min-w-0 items-center gap-2 border-t border-border pt-2">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                          <span className="whitespace-nowrap">{formatDate(entry.date)}</span>
                          <span className="whitespace-nowrap">{t(business && business.amountDue > 0 ? "Udhaar" : entry.paymentMethod)}</span>
                          {business?.party && <span className="max-w-[40vw] truncate rounded-full bg-secondary px-2 py-1 text-foreground">{business.party}</span>}
                          <span className="max-w-[36vw] truncate">{categoryNames.get(entry.categoryId) ?? t("Uncategorized")}</span>
                        </p>
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button type="button" aria-label={t("Actions for {name}", { name: entry.description })} data-testid={`button-entry-actions-mobile-${entry.id}`} className="grid size-11 shrink-0 place-items-center rounded-md border border-border text-lg font-bold text-muted-foreground hover:bg-secondary">⋮</button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuItem onClick={() => setViewEntry(entry)}>{t("View Entry")}</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleOpenEditEntry(entry)}>{t("Edit Entry")}</DropdownMenuItem>
                          {business && business.amountDue > 0 && business.type === "income" && <DropdownMenuItem onClick={() => shareCreditReminder(business)} data-testid={`menu-credit-reminder-mobile-${entry.id}`}><MessageCircle size={14} className="mr-2" aria-hidden="true"/>{t("Send WhatsApp reminder")}</DropdownMenuItem>}
                          <DropdownMenuItem onClick={() => setLocation(`/invoices?entryId=${entry.id}&storeId=${entry.storeId}&date=${entry.date}`)}>{t("Generate Bill")}</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => { setRowUploadEntry(entry); rowFileInputRef.current?.click(); }}>{entry.imageUrl ? t("Change Photo") : t("Attach Photo")}</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => shareOrCopy(t, buildEntryText(t, entry, store?.name ?? t("Store"), formattedDate), toast, "entry_shared")}>{t("Share Entry")}</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem disabled={deleteEntry.isPending} className="text-destructive focus:text-destructive" onClick={() => handleOpenDelete(entry)}>{t("Delete Entry")}</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ── View Entry Dialog ─────────────────────────────────────── */}
      <Dialog open={!!viewEntry} onOpenChange={(o) => { if (!o) setViewEntry(null); }}>
        {viewEntry && (
          <DialogContent className="rounded-none sm:rounded-none max-w-sm">
            <DialogHeader>
              <DialogTitle className="font-serif text-2xl">{viewEntry.description}</DialogTitle>
              <DialogDescription>{t("Recorded entry, voucher and saved receipt details.")}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 pt-1">
              <div className="border-b border-border pb-3 text-xs text-muted-foreground">
                <p className="font-mono text-foreground">{viewEntry.voucherNumber ?? t("Voucher pending")}</p>
                <p className="mt-1">{t("Updated {date}", { date: dateTime(viewEntry.updatedAt) })}</p>
                {viewEntry.taxPaid != null && <p className="mt-1">{t("Explicit GST paid within Cost: {amount}", { amount: `₹${fmt(viewEntry.taxPaid)}` })}</p>}
              </div>
              {/* Image */}
              {viewEntry.imageUrl ? (
                <div>
                  <p className="font-sans text-[10px] uppercase tracking-widest text-muted-foreground mb-2">{t("Photo")}</p>
                  <a href={imageUrlForBrowser(viewEntry.imageUrl)} target="_blank" rel="noreferrer">
                    <img src={imageUrlForBrowser(viewEntry.imageUrl)} alt={t("receipt")} className="w-full max-h-64 object-contain border border-border bg-secondary/20" />
                  </a>
                  <p className="font-sans text-[9px] text-muted-foreground mt-1">{t("Tap image to open full size")}</p>
                </div>
              ) : (
                <div className="border border-dashed border-border p-6 flex flex-col items-center gap-2 bg-secondary/20">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted-foreground"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                  <p className="font-sans text-xs text-muted-foreground">{t("No photo attached")}</p>
                  <button
                    onClick={() => { setViewEntry(null); setRowUploadEntry(viewEntry); rowFileInputRef.current?.click(); }}
                    className="font-sans text-xs border border-primary px-3 py-1.5 hover:bg-primary hover:text-primary-foreground transition-colors mt-1"
                  >
                    {t("Attach Photo")}
                  </button>
                </div>
              )}

              {/* Details grid */}
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: msg("Cost / Expenses"), value: `₹${fmt(viewEntry.invest)}`, color: INVEST_COLOR },
                  { label: msg("Income / Money in"), value: `₹${fmt(viewEntry.profit)}`, color: PROFIT_COLOR },
                  { label: msg("Profit"), value: `₹${fmt(viewEntry.profit - viewEntry.invest)}`, color: NET_COLOR },
                  { label: msg("Payment method"),  value: t(viewEntry.paymentMethod),      color: (METHOD_STYLE[viewEntry.paymentMethod] ?? METHOD_STYLE.Cash).text },
                ].map((item) => (
                  <div key={item.label} className="p-3 border border-border">
                    <p className="font-sans text-[9px] uppercase tracking-widest text-muted-foreground mb-1">{t(item.label)}</p>
                    <p className={`${item.label === "Payment method" ? "font-sans" : "numeric"} text-sm font-bold`} style={{ color: item.color }}>{item.value}</p>
                  </div>
                ))}
              </div>

              {/* Action buttons */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  onClick={() => { setViewEntry(null); handleOpenEditEntry(viewEntry); }}
                  className="border border-primary font-sans text-xs py-2 hover:bg-primary hover:text-primary-foreground transition-colors"
                >
                  {t("Edit")}
                </button>
                <button
                  onClick={() => shareOrCopy(t, buildEntryText(t, viewEntry, store?.name ?? t("Store"), formattedDate), toast, "entry_shared")}
                  className="border border-border font-sans text-xs py-2 hover:bg-secondary transition-colors"
                  style={{ color: NET_COLOR, borderColor: NET_COLOR }}
                >
                  {t("Share")}
                </button>
                <button
                  onClick={() => handleOpenDelete(viewEntry)}
                  disabled={deleteEntry.isPending}
                  data-testid={`button-delete-entry-${viewEntry.id}`}
                  className="border border-destructive text-destructive font-sans text-xs py-2 hover:bg-destructive hover:text-destructive-foreground transition-colors"
                >
                  {t("Delete")}
                </button>
              </div>
            </div>
            <DeleteEntryConfirmation
              open={!!deleteTarget}
              pending={deleteEntry.isPending}
              error={deleteError}
              onOpenChange={(open) => {
                if (!open && !deleteEntry.isPending) setDeleteTarget(null);
              }}
              onCancel={() => {
                if (!deleteEntry.isPending) setDeleteTarget(null);
              }}
              onConfirm={handleDeleteEntry}
            />
          </DialogContent>
        )}
      </Dialog>

      {!viewEntry && (
        <DeleteEntryConfirmation
          open={!!deleteTarget}
          pending={deleteEntry.isPending}
          error={deleteError}
          onOpenChange={(open) => {
            if (!open && !deleteEntry.isPending) setDeleteTarget(null);
          }}
          onCancel={() => {
            if (!deleteEntry.isPending) setDeleteTarget(null);
          }}
          onConfirm={handleDeleteEntry}
        />
      )}

      {/* ── Add / Edit Entry Dialog ───────────────────────────────── */}
      <Dialog open={isEntryDialogOpen} onOpenChange={setIsEntryDialogOpen}>
        <DialogContent className="rounded-none sm:rounded-none w-[calc(100vw-2rem)] max-w-[540px] sm:max-w-[540px] overflow-y-auto max-h-[90dvh]">
          <DialogHeader>
            <DialogTitle className="font-serif text-3xl">{editingEntry ? t("Edit Entry") : t("New Entry")}</DialogTitle>
            <DialogDescription>{editingEntry ? t("Update this entry and keep a record of the changes.") : t("Record money out and money in for this day.")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEntry} onKeyDown={handleEntryFormKeyDown} className="space-y-5 pt-2">

            {/* Photo section — always at top, always visible */}
            <div className="border border-dashed border-border p-3 bg-secondary/20">
              <Label className="font-sans text-[10px] uppercase tracking-widest text-muted-foreground block mb-2">
                {t("Bill / Receipt Photo (optional)")}
              </Label>
              <div className="flex items-center gap-3">
                {pendingImageUrl ? (
                  <a href={imageUrlForBrowser(pendingImageUrl)} target="_blank" rel="noreferrer">
                    <img src={imageUrlForBrowser(pendingImageUrl)} alt={t("preview")} className="w-16 h-16 object-cover border border-border shrink-0" />
                  </a>
                ) : (
                  <div className="w-16 h-16 border border-dashed border-border flex flex-col items-center justify-center shrink-0 bg-background">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted-foreground"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                    <span className="font-sans text-[8px] text-muted-foreground mt-1">{t("No Photo")}</span>
                  </div>
                )}
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    data-testid="button-attach-entry-photo"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploading}
                    className="border border-primary bg-card font-sans text-xs px-4 py-2 hover:bg-primary hover:text-primary-foreground transition-colors disabled:opacity-50"
                  >
                    {isUploading ? t("Uploading...") : pendingImageUrl ? t("Change Photo") : t("Attach Photo")}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="button-scan-entry-receipt"
                      onClick={handleScanEntryReceipt}
                      disabled={isUploading || !!ocrStatus.startsWith(t("Reading receipt on this device…"))}
                      className="inline-flex items-center gap-2 border border-border bg-card px-4 py-2 font-sans text-xs hover:bg-secondary disabled:opacity-50"
                    >
                      <ScanLine size={14} /> {ocrStatus.startsWith(t("Reading receipt on this device…")) ? t("Scanning…") : t("Scan Receipt")}
                    </button>
                    <ReceiptScanMascot shy={receiptMascotShy} />
                  </div>
                  {pendingImageUrl && (
                    <button type="button" onClick={() => setPendingImageUrl(null)} className="font-sans text-[10px] text-destructive hover:underline text-left">
                      {t("Remove photo")}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Description */}
            <div className="space-y-2">
              <Label htmlFor="desc" className="font-sans text-[10px] uppercase tracking-widest">{t("Description")}</Label>
              <Input
                id="desc"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                required
                placeholder={t("e.g. Rice sale, Tea expense...")}
                className="rounded-none border-b border-t-0 border-l-0 border-r-0 border-primary bg-transparent focus-visible:ring-0 px-0 font-sans text-lg h-10"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="entry-date" className="font-sans text-[10px] uppercase tracking-widest">{t("Entry date")}</Label>
              <Input id="entry-date" data-testid="input-entry-date" type="date" value={entryDate} onChange={event => setEntryDate(event.target.value)} required />
            </div>
            {ocrStatus && <p role="status" data-testid="status-receipt-ocr" className="border border-border bg-secondary/30 p-3 text-sm">{ocrStatus}</p>}

            <div className="grid grid-cols-2 gap-5">
              <div className="space-y-2">
                <Label htmlFor="profit" className="font-sans text-[10px] uppercase tracking-widest" style={{ color: PROFIT_COLOR }}>{t("Income / Money In (₹)")}</Label>
                <Input id="profit" type="number" step="0.01" min="0" placeholder="0.00" value={profit} onChange={(e) => setProfit(e.target.value)}
                  className="rounded-none border-b border-t-0 border-l-0 border-r-0 bg-transparent focus-visible:ring-0 px-0 font-mono text-lg h-10"
                  style={{ borderColor: PROFIT_COLOR, color: PROFIT_COLOR }}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="cost" className="font-sans text-[10px] uppercase tracking-widest" style={{ color: INVEST_COLOR }}>{t("Cost / Expenses (₹)")}</Label>
                <Input id="cost" type="number" step="0.01" min="0" placeholder="0.00" value={invest} onChange={(e) => setInvest(e.target.value)}
                  className="rounded-none border-b border-t-0 border-l-0 border-r-0 bg-transparent focus-visible:ring-0 px-0 font-mono text-lg h-10"
                  style={{ borderColor: INVEST_COLOR, color: INVEST_COLOR }}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="tax-paid" className="font-sans text-[10px] uppercase tracking-widest">{t("GST paid within Cost (₹, optional)")}</Label>
              <Input id="tax-paid" data-testid="input-tax-paid" type="number" step="0.01" min="0" max={invest || undefined} placeholder={t("Only if known")} value={taxPaid} onChange={(event) => setTaxPaid(event.target.value)} className="rounded-none font-mono" />
              <p className="text-xs text-muted-foreground">{t("This amount is already part of Cost. Leave blank for older entries or purchases without documented GST; it is not added to your cash outflow again.")}</p>
            </div>

            {(invest || profit) && (
              <div className="flex justify-end">
                <span className="font-sans [&_strong]:font-mono text-xs text-muted-foreground">
                  {t("Total:")} <strong style={{ color: NET_COLOR }}>₹{fmt((parseFloat(invest) || 0) + (parseFloat(profit) || 0))}</strong>
                </span>
              </div>
            )}

            <div className="space-y-2">
              <Label className="font-sans text-[10px] uppercase tracking-widest">{t("Payment Method")}</Label>
              <Select value={paymentMethod} onValueChange={(val) => setPaymentMethod(val as EntryInputPaymentMethod)}>
                <SelectTrigger className="w-full rounded-none border-primary h-11 font-sans text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-none font-sans">
                  <SelectItem value={EntryInputPaymentMethod.Cash}><span style={{ color: CASH_COLOR }}>{t("Cash")}</span></SelectItem>
                  <SelectItem value={EntryInputPaymentMethod.UPI}><span style={{ color: UPI_COLOR }}>{t("UPI / PhonePe")}</span></SelectItem>
                  <SelectItem value={EntryInputPaymentMethod.Bank}><span style={{ color: BANK_COLOR }}>{t("Bank Transfer")}</span></SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="entry-category">{t("Expense Category")}</Label>
              <Select value={categoryId == null ? "none" : String(categoryId)} onValueChange={(value) => setCategoryId(value === "none" ? null : Number(value))}>
                <SelectTrigger id="entry-category" className="w-full rounded-none border-primary h-11">
                  <SelectValue placeholder={t("Uncategorized")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("Uncategorized")}</SelectItem>
                  {categories?.filter((category) => category.id != null).map((category) => (
                    <SelectItem key={category.id} value={String(category.id)}>{category.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex gap-3 pt-1">
              <Button type="submit" disabled={createEntry.isPending || updateEntry.isPending || isUploading}
                className="flex-1 rounded-none font-sans tracking-wide border-2 border-primary hover:bg-transparent hover:text-primary transition-colors">
                {editingEntry ? t("Save Changes") : t("Add Entry")}
              </Button>
              <Button type="button" variant="outline" onClick={() => setIsEntryDialogOpen(false)} className="rounded-none font-sans text-sm border-border">
                {t("Cancel")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
