import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { format, startOfMonth, endOfMonth } from "date-fns";
import { Download, FileSpreadsheet, FileText, Pencil, Share2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetMeQueryKey, getGetBusinessPreferencesQueryKey, getListStoresQueryKey,
  getGetBusinessReportQueryKey, getListCategoriesQueryKey, useGetMe, useGetBusinessPreferences,
  useListStores, useGetBusinessReport, useUpdateBusinessEntryParty, useUpdateStorePartyName,
  useCreateBusinessDueAdjustment, useUpdateCategory,
} from "@workspace/api-client-react";
import type { BusinessReport } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n";
import { useToast } from "@/hooks/use-toast";
import { buildBusinessReportWorkbook, type BusinessReportWorkbookData } from "@/lib/business-report-xlsx";
import { exportBusinessReportPdf } from "@/lib/business-report-pdf";
import { formatBusinessReportPeriod } from "@/lib/business-report-format";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";
import { SummaryShareMenu } from "@/components/summary-share-menu";
import { formatBalance } from "@/lib/document-output";

type DataRow = Record<string, unknown>;
type Summary = {
  income: number; expense: number; profit: number; openingBalance: number; closingBalance: number;
  moneyIn: number; moneyOut: number; cashBalance: number; bankBalance: number; receivable: number;
  payable: number; outputGst: number; inputGst: number; estimatedGstPayable: number; hasGst: boolean;
  balanceSide: string;
};
type ExpandedReport = BusinessReport & {
  summary: Summary;
  transactions: DataRow[];
  journal: DataRow[];
  categories: DataRow[];
  parties: DataRow[];
  monthly: DataRow[];
  gstRates: DataRow[];
};

const dataColumnLabels: Record<string, string> = {
  date: "Date",
  voucherNumber: "Voucher",
  voucherType: "Voucher type",
  description: "Description",
  account: "Account",
  party: "Party",
  type: "Type",
  category: "Category",
  expense: "Cost / expenses",
  receivable: "Customer receivable",
  payable: "Supplier payable",
  overdue: "Due",
  amountDue: "Amount due",
  balance: "Running balance",
  income: "Income",
  profit: "Profit",
  month: "Month",
  rate: "GST rate",
  taxableValue: "Taxable value",
  outputGst: "Output GST",
  inputGst: "Input GST",
  cgst: "CGST",
  sgst: "SGST",
  igst: "IGST",
  debit: "Debit",
  credit: "Credit",
};

type PartyEditTarget =
  | { scope: "entry"; entryId: number }
  | { scope: "group"; type: "customer" | "supplier"; oldName: string };

const textValue = (row: DataRow, key: string) => String(row[key] ?? "");
const numberValue = (row: DataRow, key: string) => Number(row[key] ?? 0);
const cleanFilePart = (value: string) => value.replace(/[^a-z0-9-]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
const newRequestId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
function csvCell(value: unknown): string {
  let text = String(value ?? "");
  if (/^[\t\r]/.test(text) || /^\s*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export default function BusinessReports() {
  const { t, date: formatDate, lang } = useI18n();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const today = new Date();
  const [storeId, setStoreId] = useState(() => getSelectedStoreId() ?? 0);
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");
  const [startDate, setStartDate] = useState(format(startOfMonth(today), "yyyy-MM-dd"));
  const [endDate, setEndDate] = useState(format(endOfMonth(today), "yyyy-MM-dd"));
  const [exporting, setExporting] = useState(false);
  const [partyTarget, setPartyTarget] = useState<PartyEditTarget | null>(null);
  const [partyName, setPartyName] = useState("");
  const [categoryTarget, setCategoryTarget] = useState<{ id: number } | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [dueTarget, setDueTarget] = useState<{ entryId: number; amountDue: number; entryDate: string; requestId: string } | null>(null);
  const [adjustmentAmount, setAdjustmentAmount] = useState("");
  const [adjustmentDate, setAdjustmentDate] = useState(format(today, "yyyy-MM-dd"));
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [formError, setFormError] = useState("");
  const updateEntryParty = useUpdateBusinessEntryParty();
  const updateStorePartyName = useUpdateStorePartyName();
  const createDueAdjustment = useCreateBusinessDueAdjustment();
  const updateCategory = useUpdateCategory();
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const preferences = useGetBusinessPreferences({ query: { enabled: !!me.data, queryKey: getGetBusinessPreferencesQueryKey() } });
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: getListStoresQueryKey() } });
  useEffect(() => { if (preferences.data) setCurrency(preferences.data.currency ?? "INR"); }, [preferences.data]);
  useEffect(() => { if (stores.data?.length && !stores.data.some(s => s.id === storeId)) { setStoreId(stores.data[0].id); setSelectedStoreId(stores.data[0].id); } }, [stores.data, storeId]);
  useEffect(() => { if (me.isError) window.location.assign("/login"); }, [me.isError]);
  const params = { storeId, startDate, endDate, currency };
  const report = useGetBusinessReport(params, {
    query: { enabled: !!me.data && !!storeId && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate) && startDate <= endDate, queryKey: getGetBusinessReportQueryKey(params) },
  });
  const data = report.data as ExpandedReport | undefined;
  const store = stores.data?.find(s => s.id === storeId);
  const fmt = (value: number) => new Intl.NumberFormat(lang === "en" ? "en-IN" : `${lang}-IN-u-nu-latn`, {
    style: "currency", currency, maximumFractionDigits: 2,
  }).format(value);
  const fileBase = useMemo(() => `cash-chatter-${cleanFilePart(store?.name ?? "report")}-${startDate}-${endDate}`, [store?.name, startDate, endDate]);
  const categoryRows = (data?.categories ?? []).map(row => ({
    label: textValue(row, "category") || t("Uncategorized"),
    values: [fmt(numberValue(row, "expense"))],
  }));
  const categoryPeriodLabel = `${formatDate(startDate)} – ${formatDate(endDate)}`;
  const categoryShareText = [
    `${store?.name ?? t("Store")} · ${t("Expense category summary")}`,
    categoryPeriodLabel,
    "",
    categoryRows.length
      ? categoryRows.map(row => `${row.label}: ${t("Cost / expenses")} ${row.values[0]}`).join("\n")
      : t("No entries"),
  ].join("\n");
  const invalidateReportData = () => {
    void client.invalidateQueries({ queryKey: ["/api/business/reports"] });
    void client.invalidateQueries({ queryKey: ["/api/business/entries"] });
    void client.invalidateQueries({ queryKey: ["/api/entries"] });
    void client.invalidateQueries({ queryKey: ["/api/reports/period"] });
    if (storeId) void client.invalidateQueries({ queryKey: getListCategoriesQueryKey(storeId) });
  };

  const editTransaction = (row: DataRow) => {
    const entryId = Number(row.entryId);
    const entry = data?.entries.find(item => item.id === entryId && item.storeId === storeId);
    if (!entry) {
      toast({ title: t("Could not load the entry."), variant: "destructive" });
      return;
    }
    setSelectedStoreId(storeId);
    if (entry.legacy) {
      const params = new URLSearchParams({ storeId: String(storeId), date: entry.date, entryId: String(entry.id), edit: "1" });
      navigate(`/cashbook?${params.toString()}`);
      return;
    }
    const params = new URLSearchParams({ storeId: String(storeId), entryId: String(entry.id) });
    navigate(`/add?${params.toString()}`);
  };

  const editEntryParty = (row: DataRow) => {
    const entryId = Number(row.entryId);
    const entry = data?.entries.find(item => item.id === entryId && item.storeId === storeId);
    if (!entry) {
      toast({ title: t("Could not load the entry."), variant: "destructive" });
      return;
    }
    setFormError("");
    setPartyName(textValue(row, "party") || entry.party || "");
    setPartyTarget({ scope: "entry", entryId });
  };

  const editPartyGroup = (row: DataRow) => {
    const name = textValue(row, "party");
    if (!name || name === "Unspecified") return;
    setFormError("");
    setPartyName(name);
    setPartyTarget({
      scope: "group",
      type: textValue(row, "type").toLowerCase() === "customer" ? "customer" : "supplier",
      oldName: name,
    });
  };

  const editExpenseCategory = (row: DataRow) => {
    const id = Number(row.categoryId);
    if (!Number.isSafeInteger(id) || id <= 0) return;
    setFormError("");
    setCategoryName(textValue(row, "category"));
    setCategoryTarget({ id });
  };

  const openDueAdjustment = (row: DataRow) => {
    const entryId = Number(row.entryId);
    const entry = data?.entries.find(item => item.id === entryId && item.storeId === storeId);
    if (!entry || entry.legacy) {
      toast({ title: t("Due adjustments are available for new business entries only."), variant: "destructive" });
      return;
    }
    setFormError("");
    setDueTarget({ entryId, amountDue: numberValue(row, "amountDue"), entryDate: entry.date, requestId: newRequestId() });
    setAdjustmentAmount("");
    setAdjustmentReason("");
    const todayDate = format(new Date(), "yyyy-MM-dd");
    setAdjustmentDate(endDate < todayDate ? endDate : todayDate);
  };

  const savePartyName = () => {
    const name = partyName.trim();
    if (!partyTarget || !name) {
      setFormError(t("Enter a party name."));
      return;
    }
    if (partyTarget.scope === "group" && name === partyTarget.oldName) {
      setPartyTarget(null);
      return;
    }
    const onSuccess = () => {
      invalidateReportData();
      setPartyTarget(null);
      toast({ title: t("Party updated.") });
    };
    const onError = () => setFormError(t("Could not update the party. Please try again."));
    if (partyTarget.scope === "entry") {
      updateEntryParty.mutate({ entryId: partyTarget.entryId, data: { party: name } }, { onSuccess, onError });
    } else if (storeId) {
      updateStorePartyName.mutate({
        data: { storeId, type: partyTarget.type, oldName: partyTarget.oldName, newName: name },
      }, { onSuccess, onError });
    }
  };

  const saveCategoryName = () => {
    const name = categoryName.trim();
    if (!categoryTarget || !name || !storeId) {
      setFormError(t("Enter a category name."));
      return;
    }
    updateCategory.mutate({
      storeId, categoryId: categoryTarget.id, data: { name },
    }, {
      onSuccess: () => {
        invalidateReportData();
        setCategoryTarget(null);
        toast({ title: t("Category updated.") });
      },
      onError: () => setFormError(t("Could not update the category. It may already exist.")),
    });
  };

  const saveDueAdjustment = () => {
    if (!dueTarget) return;
    const amount = Number(adjustmentAmount);
    const todayDate = format(new Date(), "yyyy-MM-dd");
    if (!Number.isFinite(amount) || amount === 0 || !adjustmentReason.trim()) {
      setFormError(t("Enter a non-zero amount and reason."));
      return;
    }
    if (amount < -dueTarget.amountDue) {
      setFormError(t("The adjustment cannot reduce the amount due below zero."));
      return;
    }
    if (!adjustmentDate || adjustmentDate > endDate || adjustmentDate > todayDate) {
      setFormError(t("Choose a date within the selected report period and not after today."));
      return;
    }
    createDueAdjustment.mutate({
      entryId: dueTarget.entryId,
      data: { amount, date: adjustmentDate, reason: adjustmentReason.trim(), requestId: dueTarget.requestId },
    }, {
      onSuccess: () => {
        invalidateReportData();
        setDueTarget(null);
        toast({ title: t("Amount due adjusted.") });
      },
      onError: () => setFormError(t("Could not adjust the amount due. Check the amount and date.")),
    });
  };

  const shareText = async (title: string, text: string) => {
    try {
      if (navigator.share) {
        try {
          await navigator.share({
            title,
            text: `Cash Chatter\n${text.trim()}\n\n${t("Shared from Cash Chatter")}`,
          });
          return;
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") return;
        }
      }
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard is unavailable");
      await navigator.clipboard.writeText(`Cash Chatter\n${text.trim()}\n\n${t("Shared from Cash Chatter")}`);
      toast({ title: t("Copied to clipboard"), description: t("Paste anywhere to share.") });
    } catch {
      toast({ title: t("Share failed"), description: t("Could not share or copy."), variant: "destructive" });
    }
  };

  const shareTransaction = (row: DataRow) => {
    const description = textValue(row, "description") || t("No description");
    const details = [
      `${t("Date")}: ${formatDate(textValue(row, "date"))}`,
      `${t("Description")}: ${description}`,
      textValue(row, "voucherNumber") ? `${t("Voucher")}: ${textValue(row, "voucherNumber")}` : "",
      textValue(row, "party") ? `${t("Party")}: ${textValue(row, "party")}` : "",
      `${t("Payment method")}: ${t(textValue(row, "paymentMethod"))}`,
      `${t("Money in")}: ${numberValue(row, "moneyIn") ? fmt(numberValue(row, "moneyIn")) : "—"}`,
      `${t("Money out")}: ${numberValue(row, "moneyOut") ? fmt(numberValue(row, "moneyOut")) : "—"}`,
      `${t("Due")}: ${numberValue(row, "amountDue") ? fmt(numberValue(row, "amountDue")) : "—"}`,
      `${t("Running balance")}: ${formatBalance(numberValue(row, "balance"), amount => fmt(amount))}`,
      row.settlement === true ? t("Settlement") : "",
    ].filter(Boolean);
    return shareText(description, [store?.name, ...details].filter(Boolean).join("\n"));
  };

  const shareJournalLine = (row: DataRow) => {
    const description = textValue(row, "description") || t("No description");
    const details = [
      `${t("Date")}: ${formatDate(textValue(row, "date"))}`,
      `${t("Description")}: ${description}`,
      textValue(row, "voucherNumber") ? `${t("Voucher")}: ${textValue(row, "voucherNumber")}` : "",
      `${t("Account")}: ${t(textValue(row, "account"))}`,
      textValue(row, "party") ? `${t("Party")}: ${textValue(row, "party")}` : "",
      `${t("Debit")}: ${numberValue(row, "debit") ? fmt(numberValue(row, "debit")) : "—"}`,
      `${t("Credit")}: ${numberValue(row, "credit") ? fmt(numberValue(row, "credit")) : "—"}`,
      row.amountDue != null ? `${t("Amount due")}: ${fmt(numberValue(row, "amountDue"))}` : "",
      `${t("Running balance")}: ${formatBalance(numberValue(row, "balance"), amount => fmt(amount))}`,
    ].filter(Boolean);
    return shareText(description, [store?.name, ...details].filter(Boolean).join("\n"));
  };

  const downloadCsv = () => {
    if (!data) return;
    try {
      const gstColumns = data.summary.hasGst ? ["GST rate", "Taxable value", "CGST", "SGST", "IGST", "GST amount"] : [];
      const headings = ["Date", "Voucher", "Description", "Type", "Payment method", "Currency", "Party", "Category", "Amount", ...gstColumns, "Total", "Amount paid", "Amount due", "Due date", "Needs review"];
      const rows = data.entries.map(entry => {
        const categoryName = data.transactions.find(row => Number(row.entryId) === entry.id)?.category ?? "";
        const values: unknown[] = [
          entry.date, entry.voucherNumber ?? "", entry.description, entry.type, entry.paymentMethod, entry.currency,
          entry.party ?? "", categoryName, entry.amount,
        ];
        if (data.summary.hasGst) values.push(entry.gstApplicable ? `${entry.gstRate ?? 0}%` : "", entry.taxableValue, entry.cgst, entry.sgst, entry.igst, entry.gstAmount);
        values.push(entry.totalAmount, entry.amountPaid, entry.amountDue, entry.dueDate ?? "", entry.needsReview ? "Yes" : "No");
        return values;
      });
      downloadBlob(new Blob(["\uFEFF", [headings, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n"), "\r\n"], { type: "text/csv;charset=utf-8" }), `${fileBase}.csv`);
    } catch (cause) {
      toast({
        title: t("Could not prepare the export. Please try again."),
        description: cause instanceof Error ? cause.message : undefined,
        variant: "destructive",
      });
    }
  };

  const downloadXlsx = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const workbook = buildBusinessReportWorkbook(
        data as unknown as BusinessReportWorkbookData,
        currency,
        startDate,
        endDate,
      );
      const buffer = await workbook.xlsx.writeBuffer();
      downloadBlob(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${fileBase}.xlsx`);
    } catch (cause) {
      toast({
        title: t("Could not prepare the export. Please try again."),
        description: cause instanceof Error ? cause.message : undefined,
        variant: "destructive",
      });
    } finally { setExporting(false); }
  };

  const downloadPdf = async () => {
    if (!data || !store) return;
    setExporting(true);
    try {
      const [startYear, startMonth, startDay] = startDate.split("-").map(Number);
      const [endYear, endMonth, endDay] = endDate.split("-").map(Number);
      const sameDate = startDate === endDate;
      const wholeMonth = startYear === endYear && startMonth === endMonth && startDay === 1 &&
        endDay === new Date(endYear, endMonth, 0).getDate();
      const reportName = sameDate ? "Daily report" : wholeMonth ? "Monthly report" : "Business report";
      await exportBusinessReportPdf({
        shopName: store.name,
        reportName,
        periodLabel: formatBusinessReportPeriod(startDate, endDate),
        generatedAt: data.generatedAt,
        currency,
        summary: data.summary,
        entries: data.entries.map(entry => ({
          id: entry.id,
          date: entry.date,
          description: entry.description,
          party: entry.party ?? "",
          type: entry.type,
          paymentMethod: entry.paymentMethod,
          amount: entry.amount,
          totalAmount: entry.totalAmount,
          amountPaid: entry.amountPaid,
          amountDue: entry.amountDue,
          imageUrl: entry.imageUrl,
        })),
        transactions: data.transactions,
        categories: data.categories,
      }, `${fileBase}.pdf`);
    } catch (cause) {
      toast({
        title: t("Could not prepare the export. Please try again."),
        description: cause instanceof Error ? cause.message : undefined,
        variant: "destructive",
      });
    } finally { setExporting(false); }
  };

  const card = (label: string, value: number, note?: string, displayValue = fmt(value)) => <div key={label} className="border border-border bg-card p-4 sm:p-5"><p className="text-xs text-muted-foreground">{label}</p><p className="numeric mt-2 text-xl font-semibold">{displayValue}</p>{note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}</div>;
  if (me.isLoading || stores.isLoading) return <div className="mx-auto max-w-6xl space-y-4 p-6"><div className="h-8 w-48 animate-pulse bg-secondary"/><div className="h-64 animate-pulse bg-secondary"/></div>;
  if (!me.data) return null;

  return <div className="mx-auto max-w-7xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
      <div><p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{t("Cash Chatter")}</p><h1 className="mt-1 text-3xl font-bold">{t("Business reports")}</h1><p className="mt-1 text-sm text-muted-foreground">{t("Cash flow, profit, customer dues and accountant-ready records.")}</p></div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={!data || exporting} className="min-h-11" onClick={() => void downloadPdf()}><FileText size={16}/>{t("PDF")}</Button>
        <Button type="button" variant="outline" disabled={!data || exporting} className="min-h-11" onClick={() => void downloadXlsx()}><FileSpreadsheet size={16}/>{t("Excel workbook")}</Button>
        <Button type="button" variant="outline" disabled={!data || exporting} className="min-h-11" onClick={downloadCsv}><Download size={16}/>{t("CSV")}</Button>
      </div>
    </header>
    <section className="flex flex-wrap items-end gap-3 border border-border bg-card p-4">
      <label className="grid min-w-48 flex-1 gap-1 text-xs font-medium">{t("Shop")}<select aria-label={t("Shop")} className="min-h-11 rounded-md border border-border bg-background px-3 text-base" value={storeId} onChange={e => { const id = Number(e.target.value); setStoreId(id); setSelectedStoreId(id); }}>{stores.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="grid gap-1 text-xs font-medium">{t("From")}<Input aria-label={t("From")} type="date" className="min-h-11 text-base" value={startDate} onChange={e => setStartDate(e.target.value)}/></label>
      <label className="grid gap-1 text-xs font-medium">{t("To")}<Input aria-label={t("To")} type="date" className="min-h-11 text-base" value={endDate} onChange={e => setEndDate(e.target.value)}/></label>
      <label className="grid gap-1 text-xs font-medium">{t("Currency")}<select className="min-h-11 rounded-md border border-border bg-background px-3 text-base" value={currency} onChange={e => setCurrency(e.target.value as "INR" | "USD")}><option value="INR">₹ INR</option><option value="USD">$ USD</option></select></label>
    </section>
    {report.isLoading ? <div className="h-60 animate-pulse bg-secondary"/> : report.isError ? <section role="alert" className="border border-destructive/30 bg-card p-6"><h2 className="font-semibold">{t("Business report could not load.")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("Your records are unchanged. Check the dates and try again.")}</p><Button variant="outline" className="mt-4 min-h-11" onClick={() => report.refetch()}>{t("Retry")}</Button></section> : data && <>
      <div className="space-y-5 bg-background p-1">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-[#17304c] bg-white px-5 py-4 text-[#17273a]">
          <div className="flex items-center gap-3">
            <img src="/brand-mark.svg" alt="" className="size-12 object-contain"/>
            <span className="font-serif text-lg font-semibold">{t("Cash Chatter")}</span>
          </div>
          <div className="flex min-w-0 items-center gap-3">
            {store?.logoPath && <img src={store.logoPath.startsWith("/objects/") ? `/api/storage${store.logoPath}` : store.logoPath} alt="" className="size-12 shrink-0 object-contain"/>}
            <div><h2 className="font-semibold">{store?.name ?? t("Store")}</h2><p className="text-xs text-[#66717d]">{formatDate(startDate)} – {formatDate(endDate)}</p></div>
          </div>
        </header>
        <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {card(t("Income"), data.summary.income)}
          {card(t("Cost / expenses"), data.summary.expense)}
          {card(t("Profit"), data.summary.profit)}
          {card(t("Opening balance"), data.summary.openingBalance, undefined, formatBalance(data.summary.openingBalance, fmt))}
          {card(t("Closing balance"), data.summary.closingBalance, undefined, formatBalance(data.summary.closingBalance, fmt))}
          {card(t("Cash balance"), data.summary.cashBalance)}
          {card(t("Bank / UPI balance"), data.summary.bankBalance)}
          {card(t("Customer receivable"), data.summary.receivable)}
          {card(t("Supplier payable"), data.summary.payable)}
        </section>
        {data.summary.hasGst && <section className="grid gap-2 border border-border bg-card p-4 sm:grid-cols-3">
          {card(t("Output GST"), data.summary.outputGst)}
          {card(t("Input GST"), data.summary.inputGst)}
          {card(t("Estimated GST payable"), data.summary.estimatedGstPayable)}
          <p className="text-xs text-muted-foreground sm:col-span-3">{t("GST is a bookkeeping estimate, not a tax return or advice. Confirm treatment with your accountant.")}</p>
        </section>}
        <section className="border border-border bg-card">
          <div className="border-b border-border p-4"><h2 className="text-xl font-semibold">{t("Transaction history")}</h2></div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1120px] table-auto text-left text-sm">
              <thead className="bg-secondary/70"><tr>
                {[t("Date"), t("Voucher"), t("Description"), t("Party"), t("Payment method"), t("Money in"), t("Money out"), t("Due"), t("Running balance")].map(h => <th key={h} className="whitespace-nowrap px-3 py-3">{h}</th>)}
                <th className="px-3 py-3"><span className="sr-only">{t("Actions")}</span></th>
              </tr></thead>
              <tbody>
                {data.transactions.map((r, i) => <tr key={`${r.entryId}-${r.date}-${i}`} className="border-t border-border/70 align-top">
                  <td className="numeric whitespace-nowrap px-3 py-3">{formatDate(textValue(r, "date"))}</td>
                  <td className="whitespace-nowrap px-3 py-3">{textValue(r, "voucherNumber") || "—"}</td>
                  <td className="max-w-72 whitespace-normal break-words px-3 py-3">
                    <span>{textValue(r, "description") || t("No description")}</span>
                    {r.settlement === true && <span className="mt-1 block text-xs text-muted-foreground">{t("Settlement")}</span>}
                  </td>
                  <td className="max-w-48 whitespace-normal break-words px-3 py-3">{textValue(r, "party") || "—"}</td>
                  <td className="max-w-36 whitespace-normal break-words px-3 py-3">{t(textValue(r, "paymentMethod"))}</td>
                  <td className="numeric whitespace-nowrap px-3 py-3">{numberValue(r, "moneyIn") ? fmt(numberValue(r, "moneyIn")) : "—"}</td>
                  <td className="numeric whitespace-nowrap px-3 py-3">{numberValue(r, "moneyOut") ? fmt(numberValue(r, "moneyOut")) : "—"}</td>
                  <td className="numeric whitespace-nowrap px-3 py-3">{numberValue(r, "amountDue") ? fmt(numberValue(r, "amountDue")) : "—"}</td>
                  <td className="numeric whitespace-nowrap px-3 py-3 font-semibold">{formatBalance(numberValue(r, "balance"), amount => fmt(amount))}</td>
                  <td className="whitespace-nowrap px-3 py-3">
                    <div className="flex items-center gap-1">
                      <Button type="button" variant="ghost" className="min-h-11 px-2" aria-label={t("Edit entry")} title={t("Edit entry")} onClick={() => editTransaction(r)}><Pencil size={15} />{t("Edit")}</Button>
                      <Button type="button" variant="ghost" className="min-h-11 px-2" aria-label={t("Share Entry")} title={t("Share Entry")} onClick={() => void shareTransaction(r)}><Share2 size={15} />{t("Share")}</Button>
                    </div>
                  </td>
                </tr>)}
                {!data.transactions.length && <tr><td className="p-6 text-center text-sm text-muted-foreground" colSpan={10}>{t("No data for this period.")}</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="space-y-3 p-3 md:hidden">
            {!data.transactions.length && <p className="p-5 text-center text-sm text-muted-foreground">{t("No data for this period.")}</p>}
            {data.transactions.map((r, i) => <article key={`mobile-${r.entryId}-${r.date}-${i}`} className="min-w-0 border border-border bg-background p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="numeric text-xs text-muted-foreground">{formatDate(textValue(r, "date"))}</p>
                <p className="numeric max-w-full break-words text-xs text-muted-foreground">{textValue(r, "voucherNumber") ? `${t("Voucher")}: ${textValue(r, "voucherNumber")}` : t("No voucher")}</p>
              </div>
              <h3 className="mt-2 break-words text-base font-semibold leading-snug">{textValue(r, "description") || t("No description")}</h3>
              {r.settlement === true && <p className="mt-1 text-xs text-muted-foreground">{t("Settlement")}</p>}
              <dl className="mt-2 grid gap-1 break-words text-xs text-muted-foreground">
                <div><dt className="inline">{t("Party")}: </dt><dd className="inline">{textValue(r, "party") || "—"}</dd></div>
                <div><dt className="inline">{t("Payment method")}: </dt><dd className="inline">{t(textValue(r, "paymentMethod")) || "—"}</dd></div>
              </dl>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-3 text-sm">
                <div><dt className="text-xs text-muted-foreground">{t("Money in")}</dt><dd className="numeric mt-1 break-words font-medium">{numberValue(r, "moneyIn") ? fmt(numberValue(r, "moneyIn")) : "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">{t("Money out")}</dt><dd className="numeric mt-1 break-words font-medium">{numberValue(r, "moneyOut") ? fmt(numberValue(r, "moneyOut")) : "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">{t("Due")}</dt><dd className="numeric mt-1 break-words">{numberValue(r, "amountDue") ? fmt(numberValue(r, "amountDue")) : "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">{t("Running balance")}</dt><dd className="numeric mt-1 break-words font-semibold">{formatBalance(numberValue(r, "balance"), amount => fmt(amount))}</dd></div>
              </dl>
              <div className="mt-4 flex gap-2 border-t border-border pt-3">
                <Button type="button" variant="outline" className="min-h-11 flex-1" aria-label={t("Edit entry")} onClick={() => editTransaction(r)}><Pencil size={15} />{t("Edit")}</Button>
                <Button type="button" variant="outline" className="min-h-11 flex-1" aria-label={t("Share Entry")} onClick={() => void shareTransaction(r)}><Share2 size={15} />{t("Share")}</Button>
              </div>
            </article>)}
          </div>
        </section>
        <section className="grid gap-4 xl:grid-cols-2">
          <DataTable title={t("Journal")} rows={data.journal} columns={["date","voucherNumber","voucherType","description","account","party","debit","credit","amountDue","balance"]} t={t} formatMoney={fmt} formatDate={formatDate} onEdit={editTransaction} onEditParty={editEntryParty} onEditDue={openDueAdjustment} onShare={shareJournalLine}/>
          <DataTable title={t("Customers and suppliers")} rows={data.parties} columns={["party","type","receivable","payable","overdue","balanceSide"]} t={t} formatMoney={fmt} formatDate={formatDate} onEditParty={editPartyGroup}/>
          <DataTable
            title={t("Expense categories")}
            rows={data.categories}
            columns={["category","expense"]}
            t={t}
            formatMoney={fmt}
            formatDate={formatDate}
            onEditCategory={editExpenseCategory}
            headerAction={
              <SummaryShareMenu
                triggerLabel={t("Share categories")}
                summaryTitle={t("Expense category summary")}
                storeName={store?.name ?? t("Store")}
                periodLabel={categoryPeriodLabel}
                text={categoryShareText}
                filename={`${fileBase}-categories.png`}
                eventName="category_summary_shared"
                testId="menu-share-business-categories"
                disabled={!data}
                columns={[t("Cost / expenses")]}
                rows={categoryRows.length ? categoryRows : [{ label: t("No entries"), values: ["—"] }]}
              />
            }
          />
          <DataTable title={t("Monthly totals")} rows={data.monthly} columns={["month","income","expense","profit",...(data.summary.hasGst?["outputGst","inputGst"]:[])]} t={t} formatMoney={fmt} formatDate={formatDate}/>
          {data.summary.hasGst && <DataTable title={t("GST by rate")} rows={data.gstRates} columns={["rate","taxableValue","outputGst","inputGst","cgst","sgst","igst"]} t={t} formatMoney={fmt} formatDate={formatDate}/>}
        </section>
      </div>
      <p className="text-xs text-muted-foreground">{t("CSV contains one row per entry. Excel includes separate sheets. PDF text is rendered by the browser to preserve Indian scripts.")}</p>
    </>}
    <Dialog open={!!partyTarget} onOpenChange={open => { if (!open) { setPartyTarget(null); setFormError(""); } }}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md bg-card">
        <DialogHeader>
          <DialogTitle>{t("Edit party")}</DialogTitle>
          <DialogDescription>{partyTarget?.scope === "group"
            ? t("Rename this party across all matching entries in this shop. Issued invoice snapshots remain unchanged.")
            : t("Correct the party name without changing amounts or issued invoices.")}</DialogDescription>
        </DialogHeader>
        <label className="grid gap-2 text-sm font-medium">
          {t("Party name")}
          <Input autoFocus className="text-base" maxLength={200} value={partyName} onChange={event => setPartyName(event.target.value)} />
        </label>
        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setPartyTarget(null)}>{t("Cancel")}</Button>
          <Button type="button" disabled={updateEntryParty.isPending || updateStorePartyName.isPending} onClick={savePartyName}>{t("Save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={!!categoryTarget} onOpenChange={open => { if (!open) { setCategoryTarget(null); setFormError(""); } }}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md bg-card">
        <DialogHeader>
          <DialogTitle>{t("Edit category")}</DialogTitle>
          <DialogDescription>{t("Changing the name keeps this category linked to its existing entries.")}</DialogDescription>
        </DialogHeader>
        <label className="grid gap-2 text-sm font-medium">
          {t("Category name")}
          <Input autoFocus className="text-base" maxLength={60} value={categoryName} onChange={event => setCategoryName(event.target.value)} />
        </label>
        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setCategoryTarget(null)}>{t("Cancel")}</Button>
          <Button type="button" disabled={updateCategory.isPending} onClick={saveCategoryName}>{t("Save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={!!dueTarget} onOpenChange={open => { if (!open) { setDueTarget(null); setFormError(""); } }}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md bg-card">
        <DialogHeader>
          <DialogTitle>{t("Adjust due")}</DialogTitle>
          <DialogDescription>{t("Current amount due")}: {fmt(dueTarget?.amountDue ?? 0)}</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t("Positive amounts increase due; negative amounts reduce due.")} {t("This records a balance adjustment, not a payment. It does not change cash or profit.")}</p>
        <label className="grid gap-2 text-sm font-medium">
          {t("Adjustment amount")}
          <Input className="text-base" type="number" inputMode="decimal" step="0.01" value={adjustmentAmount} onChange={event => setAdjustmentAmount(event.target.value)} />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          {t("Date")}
          <Input className="text-base" type="date" min={dueTarget?.entryDate} value={adjustmentDate} max={endDate < format(new Date(), "yyyy-MM-dd") ? endDate : format(new Date(), "yyyy-MM-dd")} onChange={event => setAdjustmentDate(event.target.value)} />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          {t("Reason for adjustment")}
          <Input className="text-base" maxLength={300} value={adjustmentReason} onChange={event => setAdjustmentReason(event.target.value)} />
        </label>
        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setDueTarget(null)}>{t("Cancel")}</Button>
          <Button type="button" disabled={createDueAdjustment.isPending} onClick={saveDueAdjustment}>{t("Record adjustment")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

function DataTable({ title, rows, columns, t, formatMoney, formatDate, onEdit, onShare, onEditParty, onEditDue, onEditCategory, headerAction }: {
  title: string; rows: DataRow[]; columns: string[];
  t: (key: string, vars?: Record<string, string | number | null | undefined>) => string;
  formatMoney: (value: number) => string;
  formatDate: (value: Date | string | number) => string;
  headerAction?: ReactNode;
  onEdit?: (row: DataRow) => void;
  onShare?: (row: DataRow) => void | Promise<void>;
  onEditParty?: (row: DataRow) => void;
  onEditDue?: (row: DataRow) => void;
  onEditCategory?: (row: DataRow) => void;
}) {
  const isMoney = (column: string) => /^(income|expense|profit|debit|credit|balance|receivable|payable|overdue|amountDue|taxableValue|outputGst|inputGst|cgst|sgst|igst)$/.test(column);
  const label = (column: string) => t(dataColumnLabels[column] ?? column);
  const value = (row: DataRow, column: string) => isMoney(column)
    ? row[column] == null && column === "amountDue" ? "—"
      : column === "balance"
        ? formatBalance(numberValue(row, column), formatMoney)
        : formatMoney(numberValue(row, column))
    : column === "date"
      ? formatDate(textValue(row, column))
      : column === "rate"
        ? `${textValue(row, column)}%`
        : column === "account" || column === "voucherType"
          ? t(textValue(row, column))
        : textValue(row, column) || "—";
  return <section className="min-w-0 border border-border bg-card">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {headerAction}
    </div>
    <div className="hidden max-h-[440px] overflow-auto md:block">
      <table className="w-full min-w-[620px] text-left text-sm">
        <thead className="sticky top-0 bg-secondary"><tr>
          {columns.map(column => <th key={column} className="whitespace-nowrap px-3 py-2 text-xs">{label(column)}</th>)}
          {(onEdit || onShare || onEditParty || onEditDue || onEditCategory) && <th className="px-3 py-2"><span className="sr-only">{t("Actions")}</span></th>}
        </tr></thead>
        <tbody>
          {rows.map((row, index) => <tr key={index} className="border-t border-border/70 align-top">
            {columns.map(column => <td key={column} className={`whitespace-normal break-words px-3 py-2 ${isMoney(column) ? "numeric" : ""}`}>{value(row, column)}</td>)}
            {(onEdit || onShare || onEditParty || onEditDue || onEditCategory) && <td className="whitespace-nowrap px-2 py-2">
              <div className="flex flex-wrap items-center gap-1">
                {onEdit && (row.entryId == null || row.entryEditable === true) && <Button type="button" variant="ghost" className="min-h-11 px-2" aria-label={t("Edit entry")} onClick={() => onEdit(row)}><Pencil size={15}/>{t("Edit")}</Button>}
                {onEditParty && (row.entryId != null ? row.partyEditable === true : !!row.party && row.party !== "Unspecified") && <Button type="button" variant="ghost" className="min-h-11 px-2" aria-label={t("Edit party")} onClick={() => onEditParty(row)}><Pencil size={15}/>{t("Edit party")}</Button>}
                {onEditDue && row.amountDue != null && <Button type="button" variant="ghost" className="min-h-11 px-2" aria-label={t("Adjust due")} onClick={() => onEditDue(row)}>{t("Adjust due")}</Button>}
                {onEditCategory && Number(row.categoryId) > 0 && <Button type="button" variant="ghost" className="min-h-11 px-2" aria-label={t("Edit category")} onClick={() => onEditCategory(row)}><Pencil size={15}/>{t("Edit category")}</Button>}
                {onShare && <Button type="button" variant="ghost" className="min-h-11 px-2" aria-label={t("Share Entry")} onClick={() => void onShare(row)}><Share2 size={15}/>{t("Share")}</Button>}
              </div>
            </td>}
          </tr>)}
          {!rows.length && <tr><td className="p-5 text-sm text-muted-foreground" colSpan={columns.length + (onEdit || onShare || onEditParty || onEditDue || onEditCategory ? 1 : 0)}>{t("No data for this period.")}</td></tr>}
        </tbody>
      </table>
    </div>
    <div className="space-y-3 p-3 md:hidden">
      {!rows.length && <p className="p-5 text-center text-sm text-muted-foreground">{t("No data for this period.")}</p>}
      {rows.map((row, index) => <article key={`mobile-${index}`} className="min-w-0 border border-border bg-background p-4">
        <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 text-sm">
          {columns.map(column => <div key={column} className={`min-w-0 ${column === "description" ? "col-span-2" : ""}`}>
            <dt className="break-words text-xs text-muted-foreground">{label(column)}</dt>
            <dd className={`mt-1 break-words ${isMoney(column) ? "numeric font-medium" : ""}`}>{value(row, column)}</dd>
          </div>)}
        </dl>
        {(onEdit || onShare || onEditParty || onEditDue || onEditCategory) && <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
          {onEdit && (row.entryId == null || row.entryEditable === true) && <Button type="button" variant="outline" className="min-h-11 flex-1" aria-label={t("Edit entry")} onClick={() => onEdit(row)}><Pencil size={15}/>{t("Edit")}</Button>}
          {onEditParty && (row.entryId != null ? row.partyEditable === true : !!row.party && row.party !== "Unspecified") && <Button type="button" variant="outline" className="min-h-11 flex-1" aria-label={t("Edit party")} onClick={() => onEditParty(row)}><Pencil size={15}/>{t("Edit party")}</Button>}
          {onEditDue && row.amountDue != null && <Button type="button" variant="outline" className="min-h-11 flex-1" aria-label={t("Adjust due")} onClick={() => onEditDue(row)}>{t("Adjust due")}</Button>}
          {onEditCategory && Number(row.categoryId) > 0 && <Button type="button" variant="outline" className="min-h-11 flex-1" aria-label={t("Edit category")} onClick={() => onEditCategory(row)}><Pencil size={15}/>{t("Edit category")}</Button>}
          {onShare && <Button type="button" variant="outline" className="min-h-11 flex-1" aria-label={t("Share Entry")} onClick={() => void onShare(row)}><Share2 size={15}/>{t("Share")}</Button>}
        </div>}
      </article>)}
    </div>
  </section>;
}
