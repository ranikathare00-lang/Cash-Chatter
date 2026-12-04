import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { addDays, addWeeks, addMonths, format, startOfWeek, endOfWeek, startOfMonth, endOfMonth, parseISO } from "date-fns";
import { ChevronLeft, ChevronRight, Download, Share2, FileText } from "lucide-react";
import { useGetMe, useListStores, useListCategories, useGetPeriodReport, useGetGstSummary, useListEntries, useGetBusinessReport, getGetMeQueryKey, getListCategoriesQueryKey, getGetPeriodReportQueryKey, getGetGstSummaryQueryKey, getListEntriesQueryKey, getGetBusinessReportQueryKey } from "@workspace/api-client-react";
import { exportReportCsv, type ReportSnapshot } from "@/lib/pdf-exports";
import { exportBusinessReportPdf, type BusinessReportPdfInput } from "@/lib/business-report-pdf";
import { formatBusinessReportPeriod } from "@/lib/business-report-format";
import { msg, useI18n } from "@/i18n";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";
import { SummaryShareMenu } from "@/components/summary-share-menu";
import { formatBalance } from "@/lib/document-output";

const control = "h-11 w-full border border-border bg-card px-3 text-sm outline-none focus:border-primary";

export default function Reports() {
  const { t, tn, money: fmtMoney, date: fmtDate } = useI18n();
  const money = (n: number) => fmtMoney(n, 2);
  const [, navigate] = useLocation();
  const today = new Date();
  const [period, setPeriod] = useState<"daily" | "weekly" | "monthly" | "financial-year">("weekly");
  const [anchor, setAnchor] = useState(format(new Date(), "yyyy-MM-dd"));
  const [financialYearStart, setFinancialYearStart] = useState(
    today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1,
  );
  const [storeId, setStoreId] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");
  const [shareState, setShareState] = useState("");
  const [exporting, setExporting] = useState(false);
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: ["/reports/stores"] } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  useEffect(() => {
    if (storeId !== null || !stores.data?.length) return;
    const saved = getSelectedStoreId();
    const activeId = stores.data.find(s => s.id === saved)?.id ?? stores.data[0].id;
    setStoreId(activeId);
    setSelectedStoreId(activeId);
  }, [stores.data, storeId]);
  const date = parseISO(anchor);
  const startDate = period === "daily"
    ? anchor
    : period === "weekly"
      ? format(startOfWeek(date, { weekStartsOn: 1 }), "yyyy-MM-dd")
      : period === "monthly" ? format(startOfMonth(date), "yyyy-MM-dd") : `${financialYearStart}-04-01`;
  const endDate = period === "daily"
    ? anchor
    : period === "weekly"
      ? format(endOfWeek(date, { weekStartsOn: 1 }), "yyyy-MM-dd")
      : period === "monthly" ? format(endOfMonth(date), "yyyy-MM-dd") : `${financialYearStart + 1}-03-31`;
  const periodLabel = period === "financial-year"
    ? `FY ${financialYearStart}–${String(financialYearStart + 1).slice(-2)} · ${format(parseISO(startDate), "d MMM yyyy")} – ${format(parseISO(endDate), "d MMM yyyy")}`
    : period === "daily"
      ? format(parseISO(startDate), "d MMM yyyy")
      : `${format(parseISO(startDate), "d MMM yyyy")} – ${format(parseISO(endDate), "d MMM yyyy")}`;
  const displayRange = period === "daily" ? fmtDate(startDate) : `${fmtDate(startDate)} – ${fmtDate(endDate)}`;
  const displayPeriodLabel = period === "financial-year"
    ? `${t("FY {start}–{end}", { start: financialYearStart, end: String(financialYearStart + 1).slice(-2) })} · ${displayRange}`
    : displayRange;
  const periodName = period === "daily" ? "Daily" : period === "weekly" ? "Weekly" : period === "monthly" ? "Monthly" : "Financial year";
  const params = { startDate, endDate, storeId: storeId ?? undefined };
  const report = useGetPeriodReport(params, { query: { enabled: !!storeId && !!me.data, queryKey: getGetPeriodReportQueryKey(params) } });
  const gst = useGetGstSummary({ storeId: storeId ?? undefined, startDate, endDate }, { query: { enabled: !!storeId && !!me.data, queryKey: getGetGstSummaryQueryKey({ storeId: storeId ?? undefined, startDate, endDate }) } });
  const entries = useListEntries(params, { query: { enabled: !!storeId && !!me.data, queryKey: getListEntriesQueryKey(params) } });
  const categories = useListCategories(storeId ?? 0, { query: { enabled: !!storeId && !!me.data, queryKey: getListCategoriesQueryKey(storeId ?? 0) } });
  const businessParams = { storeId: storeId ?? 0, startDate, endDate, currency: "INR" as const };
  const businessReport = useGetBusinessReport(businessParams, {
    query: { enabled: !!storeId && !!me.data, queryKey: getGetBusinessReportQueryKey(businessParams) },
  });
  const store = stores.data?.find(s => s.id === storeId);
  const loading = stores.isLoading || (storeId !== null && (report.isLoading || entries.isLoading || categories.isLoading));
  const error = stores.isError || report.isError || entries.isError || categories.isError;
  const ready = !!store && !!report.data && !!entries.data && !!categories.data && !error && !loading;
  function snapshot(): ReportSnapshot {
    if (!ready || !store || !entries.data || !categories.data) throw new Error(t("The report is still loading."));
    return {
      period, periodLabel, pdfPeriodLabel: displayPeriodLabel, storeName: store.name,
      storeAddress: store.address ?? undefined, storeContact: store.contact ?? undefined,
      logoUrl: store.logoPath?.startsWith("/objects/")
        ? `/api/storage${store.logoPath}` : store.logoPath ?? undefined,
      openingBalance: report.data.openingBalance,
      closingBalance: report.data.closingBalance,
      entries: entries.data.map(entry => ({
        date: entry.date, description: entry.description, amount: entry.total, invest: entry.invest,
        revenue: entry.profit, profit: entry.profit - entry.invest, paymentMethod: entry.paymentMethod,
        category: entry.categoryId == null ? t("Uncategorized") : categories.data.find(c => c.id === entry.categoryId)?.name ?? `Category #${entry.categoryId}`,
      })),
    };
  }
  async function download(type: "pdf" | "csv") {
    setActionError(""); setExporting(true);
    try {
      const data = { ...snapshot(), generatedAt: new Date().toISOString() };
      if (type === "pdf") {
        const detailed = businessReport.data ?? (await businessReport.refetch()).data;
        if (!detailed) throw new Error(t("The report is still loading."));
        const reportName = period === "daily"
          ? "Daily report"
          : period === "monthly" ? "Monthly report" : period === "weekly" ? "Weekly report" : "Financial year report";
        const pdfData: BusinessReportPdfInput = {
          shopName: detailed.shopName,
          reportName,
          periodLabel: period === "financial-year" ? displayPeriodLabel : formatBusinessReportPeriod(startDate, endDate),
          generatedAt: detailed.generatedAt,
          currency: "INR",
          summary: detailed.summary as unknown as BusinessReportPdfInput["summary"],
          entries: detailed.entries.map(entry => ({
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
          transactions: detailed.transactions,
          categories: detailed.categories,
        };
        await exportBusinessReportPdf(pdfData, `cash-chatter-${storeId}-${startDate}-${endDate}.pdf`);
      } else {
        exportReportCsv(data);
      }
    }
    catch (e) { setActionError(e instanceof Error ? t(e.message) : t("Could not export the report.")); }
    finally { setExporting(false); }
  }
  async function share() {
    setActionError(""); setShareState("");
    if (!ready || !report.data || !store) return;
    const lines = [
      `Cash Chatter · ${store.name}`,
      t(`${periodName} report`),
      displayPeriodLabel,
      tn(report.data.entryCount, "{count} entry", "{count} entries"),
      `${t("Opening balance")}: ${formatBalance(report.data.openingBalance, money)}`,
      `${t("Cost / expenses")}: ${money(report.data.invest)}`,
      `${t("Income / money in")}: ${money(report.data.revenue)}`,
      `${t("Profit")}: ${money(report.data.profit)}`,
      `${t("Closing balance")}: ${formatBalance(report.data.closingBalance, money)}`,
      "",
      t("Categories"),
      report.data.categories.map(c => `${c.name}: ${t("Cost / expenses")} ${money(c.invest)}, ${t("Income / money in")} ${money(c.revenue)}, ${t("Profit")} ${money(c.profit)}, ${t("Legacy total")} ${money(c.total)}`).join("\n") || t("No entries"),
      "",
      t("Payment methods"),
      report.data.paymentModes.map(p => `${t(p.paymentMethod)}: ${t("Cost / expenses")} ${money(p.invest)}, ${t("Income / money in")} ${money(p.revenue)}, ${t("Profit")} ${money(p.profit)}, ${t("Legacy total")} ${money(p.total)}`).join("\n") || t("No entries"),
    ];
    const text = lines.join("\n");
    try {
      const brandedText = `${text}\n\n${t("Shared from Cash Chatter")}`;
      if (navigator.share) await navigator.share({ title: `${store.name} · ${t(`${periodName} report`)}`, text: brandedText });
      else { await navigator.clipboard.writeText(brandedText); setShareState(t("Summary copied to clipboard.")); }
    } catch (e) { if ((e as Error).name !== "AbortError") setActionError(t("Could not share the summary. Try again.")); }
  }
  const categoryRows = (report.data?.categories ?? []).map(category => ({
    label: category.name,
    values: [money(category.invest), money(category.revenue), money(category.profit)],
  }));
  const categoryShareText = [
    `${store?.name ?? t("Store")} · ${t("Expense category summary")}`,
    displayPeriodLabel,
    "",
    categoryRows.length
      ? categoryRows.map(row => `${row.label}: ${t("Cost / expenses")} ${row.values[0]}, ${t("Income / money in")} ${row.values[1]}, ${t("Profit")} ${row.values[2]}`).join("\n")
      : t("No entries"),
  ].join("\n");
  const shift = (amount: number) => {
    if (period === "financial-year") setFinancialYearStart(value => value + amount);
    else setAnchor(format(period === "daily" ? addDays(date, amount) : period === "weekly" ? addWeeks(date, amount) : addMonths(date, amount), "yyyy-MM-dd"));
  };
  return <div className="space-y-6">
    <header className="border-b border-border pb-6"><p className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{t("A record you can take with you")}</p><h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("Reports")}</h1><p className="mt-2 text-sm text-muted-foreground">{t("Choose a period, review the figures, then share or export.")}</p></header>
    <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
      <section className="space-y-5 border border-border bg-card p-5 sm:p-6">
        <div><h2 className="font-bold">{t("Build your report")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("The preview updates as you choose.")}</p></div>
      <div className="flex flex-wrap border border-border p-1">{(["daily","weekly","monthly","financial-year"] as const).map(option => <button data-testid={`button-report-${option}`} key={option} onClick={() => setPeriod(option)} className={`flex-1 basis-1/4 py-2 text-sm font-semibold ${period === option ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}>{option === "daily" ? t("Daily") : option === "weekly" ? t("Week") : option === "monthly" ? t("Month") : t("Financial year")}</button>)}</div>
        <label className="block"><span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t("Store")}</span><select data-testid="select-report-store" value={storeId ?? ""} onChange={e => { const id = Number(e.target.value); setStoreId(id); setSelectedStoreId(id); }} className={control}>{!storeId && <option value="">{t("Select store")}</option>}{stores.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="block"><span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">{period === "daily" ? t("Date") : period === "weekly" ? t("A day in the week") : period === "monthly" ? t("Calendar month") : t("Financial year (starts in April)")}</span><input data-testid="input-report-period" type={period === "daily" || period === "weekly" ? "date" : period === "monthly" ? "month" : "number"} min={period === "financial-year" ? 2000 : undefined} max={period === "financial-year" ? 2100 : undefined} step={period === "financial-year" ? 1 : undefined} value={period === "daily" || period === "weekly" ? anchor : period === "monthly" ? anchor.slice(0, 7) : financialYearStart} onChange={e => { if (!e.target.value) return; if (period === "daily" || period === "weekly") setAnchor(e.target.value); else if (period === "monthly") setAnchor(`${e.target.value}-01`); else if (/^\d{4}$/.test(e.target.value)) setFinancialYearStart(Number(e.target.value)); }} className={`${control} numeric`}/></label>
        <div className="flex items-center justify-between border-y border-border py-3"><button data-testid="button-report-previous" aria-label={t("Previous period")} onClick={() => shift(-1)} className="p-2 hover:bg-secondary"><ChevronLeft size={17}/></button><span className="numeric text-center text-xs">{displayPeriodLabel}</span><button data-testid="button-report-next" aria-label={t("Next period")} onClick={() => shift(1)} className="p-2 hover:bg-secondary"><ChevronRight size={17}/></button></div>
        <div className="space-y-2">
          <button data-testid="button-share-report" disabled={!ready} onClick={share} className="flex w-full items-center justify-center gap-2 bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-40"><Share2 size={16}/>{period === "daily" ? t("Share daily summary") : period === "weekly" ? t("Share week summary") : period === "monthly" ? t("Share month summary") : t("Share financial year summary")}</button>
          <SummaryShareMenu
            triggerLabel={t("Share categories")}
            summaryTitle={t("Expense category summary")}
            storeName={store?.name ?? t("Store")}
            periodLabel={displayPeriodLabel}
            text={categoryShareText}
            filename={`cash-chatter-categories-${storeId ?? "store"}-${startDate}-${endDate}.png`}
            eventName="category_summary_shared"
            testId="menu-share-report-categories"
            disabled={!ready}
            columns={[t("Cost / expenses"), t("Income / money in"), t("Profit")]}
            rows={categoryRows.length ? categoryRows : [{ label: t("No entries"), values: ["—", "—", "—"] }]}
          />
          <div className="grid grid-cols-2 gap-2"><button data-testid="button-download-report-pdf" disabled={!ready || exporting} onClick={() => download("pdf")} className="flex items-center justify-center gap-2 border border-border px-3 py-3 text-sm font-semibold hover:bg-secondary disabled:opacity-40"><Download size={15}/> {t("PDF")}</button><button data-testid="button-download-report-csv" disabled={!ready || exporting} onClick={() => download("csv")} className="flex items-center justify-center gap-2 border border-border px-3 py-3 text-sm font-semibold hover:bg-secondary disabled:opacity-40"><Download size={15}/> {t("CSV")}</button></div>
        </div>
        {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}{shareState && <p role="status" className="text-sm text-profit">{shareState}</p>}
        <p className="text-xs leading-relaxed text-muted-foreground">{t("Income / money in")} = {t("Money received")}; {t("Cost / expenses")} = {t("Money paid out")}; {t("Profit")} = {t("Income")} − {t("Cost")}.</p>
      </section>
      <section aria-label={t("Live report preview")} className="min-h-[480px] border border-border bg-card">
        {loading ? <div aria-label={t("Loading report")} className="space-y-4 p-8"><div className="h-10 w-1/2 animate-pulse bg-secondary"/><div className="h-28 animate-pulse bg-secondary"/><div className="h-52 animate-pulse bg-secondary"/></div> : error ? <div className="p-8" role="alert"><h2 className="font-semibold">{t("Report could not load")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("Please try again.")}</p><button data-testid="button-retry-report" className="mt-4 bg-primary px-4 py-2 text-sm text-primary-foreground" onClick={() => { stores.refetch(); report.refetch(); entries.refetch(); categories.refetch(); }}>{t("Retry")}</button></div> : !store ? <div className="flex min-h-[480px] flex-col items-center justify-center p-8 text-center"><FileText size={28} className="text-muted-foreground"/><h2 className="mt-4 font-semibold">{t("Choose a store to begin")}</h2><p className="mt-2 text-sm text-muted-foreground">{t("Your weekly, monthly, or financial-year report will appear here.")}</p></div> : <div>
          <div className="border-t-[6px] border-primary px-6 py-7 sm:px-9"><p className="text-[11px] font-bold uppercase tracking-[0.15em] text-muted-foreground">Cash Chatter / {t(`${periodName} report`)}</p><div className="mt-4 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-2xl font-bold tracking-tight">{store.name}</h2><p className="numeric mt-1 text-xs text-muted-foreground">{displayPeriodLabel}</p></div><span className="text-xs text-muted-foreground">{tn(report.data?.entryCount ?? 0, "{count} entry", "{count} entries")}</span></div></div>
          <div className="grid grid-cols-2 gap-px border-y border-border bg-border sm:grid-cols-3 lg:grid-cols-5">{[{ label: msg("Cost / expenses"), value: report.data?.invest ?? 0, color: "text-invest" }, { label: msg("Income / money in"), value: report.data?.revenue ?? 0, color: "text-profit" }, { label: msg("Profit"), value: report.data?.profit ?? 0, color: (report.data?.profit ?? 0) < 0 ? "text-destructive" : "text-profit" }, { label: msg("Opening balance"), value: report.data?.openingBalance ?? 0, color: "text-muted-foreground" }, { label: msg("Closing balance"), value: report.data?.closingBalance ?? 0, color: "text-net" }].map(item => <div key={item.label} className="bg-card px-5 py-5"><p className="text-xs text-muted-foreground">{t(item.label)}</p><p className={`numeric mt-2 text-lg font-semibold ${item.color}`}>{money(item.value)}</p></div>)}<div className="bg-primary px-5 py-5 text-primary-foreground"><p className="text-xs opacity-70">{t("Entries")}</p><p className="numeric mt-2 text-lg font-semibold">{report.data?.entryCount ?? 0}</p></div></div>
          {!report.data?.entryCount ? <div className="px-8 py-20 text-center"><FileText size={26} className="mx-auto text-muted-foreground"/><h3 className="mt-4 font-semibold">{t("No entries in this period")}</h3><p className="mt-2 text-sm text-muted-foreground">{t("Try another week, month, or financial year to see a breakdown.")}</p></div> : <div className="grid gap-8 p-6 sm:p-9 lg:grid-cols-2"><div><h3 className="mb-4 border-b border-border pb-3 font-semibold">{t("By category")}</h3><div className="space-y-3">{report.data.categories.map((c, i) => <div key={`${c.categoryId}-${i}`} className="flex justify-between gap-4 text-sm"><div><span>{c.name}</span><p className="text-xs text-muted-foreground">{tn(c.entryCount, "{count} entry", "{count} entries")} · {t("Cost / expenses")} <span className="numeric">{money(c.invest)}</span> · {t("Income / money in")} <span className="numeric">{money(c.revenue)}</span> · {t("Profit")} <span className="numeric">{money(c.profit)}</span></p></div><span className="numeric shrink-0 font-semibold">{t("Legacy total")} {money(c.total)}</span></div>)}</div></div><div><h3 className="mb-4 border-b border-border pb-3 font-semibold">{t("By payment method")}</h3><div className="space-y-3">{report.data.paymentModes.map(p => <div key={p.paymentMethod} className="flex justify-between gap-4 text-sm"><span>{t(p.paymentMethod)} <span className="text-xs text-muted-foreground">(<span className="numeric">{p.entryCount}</span>)</span><p className="text-xs text-muted-foreground">{t("Cost / expenses")} {money(p.invest)} · {t("Income / money in")} {money(p.revenue)} · {t("Profit")} {money(p.profit)}</p></span><span className="numeric font-semibold">{t("Legacy total")} {money(p.total)}</span></div>)}</div></div></div>}
        </div>}
      </section>
    </div>
    <section aria-label={t("GST summary")} className="border border-border bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><h2 className="text-xl font-semibold">{t("GST summary")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("For {period}. GST paid is counted only when you explicitly record it on an entry.", { period: displayPeriodLabel })}</p></div>
        <button type="button" onClick={() => navigate("/ledger")} className="border border-border px-4 py-2 text-sm font-semibold hover:bg-secondary focus-visible:outline-2 focus-visible:outline-primary">{t("Open ledger · accountant exports")}</button>
      </div>
      {gst.isLoading ? <p className="mt-5 text-sm text-muted-foreground">{t("Loading GST summary…")}</p> : gst.isError ? <div role="alert" className="mt-5 text-sm text-destructive">{t("Could not load GST figures.")} <button onClick={() => gst.refetch()} className="underline">{t("Retry")}</button></div> : (
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {[{ label: msg("GST on issued invoices"), amount: gst.data?.taxCollected ?? 0 }, { label: msg("GST explicitly paid"), amount: gst.data?.taxPaid ?? 0 }, { label: msg("Estimated net liability"), amount: gst.data?.netLiability ?? 0 }].map(item => <div key={item.label} className="border border-border p-4"><p className="text-xs text-muted-foreground">{t(item.label)}</p><p className="numeric mt-2 text-lg font-semibold">{money(item.amount)}</p></div>)}
        </div>
      )}
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{t("Informational only, not a tax return. Issued-invoice GST is used as the collected estimate; historical purchases without explicitly entered GST paid are not inferred from Cost.")}</p>
    </section>
  </div>;
}