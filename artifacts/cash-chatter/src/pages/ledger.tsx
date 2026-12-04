import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ArrowDownLeft, ArrowUpRight, FileClock, FileSpreadsheet, FileText, Info, LibraryBig, RefreshCw } from "lucide-react";
import {
  useGetMe, useListStores, useGetLedgerStatement, useGetFinancialYearLedger,
  useGetGstSummary, useListDeletedEntryAudit, exportLedgerCsv,
  getGetMeQueryKey, getListStoresQueryKey, getGetLedgerStatementQueryKey,
  getGetFinancialYearLedgerQueryKey, getGetGstSummaryQueryKey, getListDeletedEntryAuditQueryKey,
} from "@workspace/api-client-react";
import { msg, useI18n } from "@/i18n";
import { ledgerAccountLabel } from "@/i18n/api-messages";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";
import { SummaryShareMenu } from "@/components/summary-share-menu";
import { exportLedgerPdf } from "@/lib/pdf-exports";
import { formatBalance } from "@/lib/document-output";

const today = new Date();
const isoLocal = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const currentFy = today.getFullYear() - (today.getMonth() < 3 ? 1 : 0);
const control = "h-11 w-full rounded-md border border-border bg-card px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary";

function downloadText(text: string, filename: string, mime: string) {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Ledger() {
  const { t, tn, currency, dateTime: formatDateTime, date: fmtDate } = useI18n();
  const [, navigate] = useLocation();
  const [storeId, setStoreId] = useState<number | undefined>(() => getSelectedStoreId() ?? undefined);
  const [period, setPeriod] = useState<"fy" | "custom">("fy");
  const [year, setYear] = useState(currentFy);
  const [startDate, setStartDate] = useState(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`);
  const [endDate, setEndDate] = useState(isoLocal(today));
  const [exporting, setExporting] = useState<"csv" | "pdf" | null>(null);
  const [exportError, setExportError] = useState("");
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: getListStoresQueryKey() } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  useEffect(() => {
    if (stores.data?.length && !stores.data.some(s => s.id === storeId)) { setStoreId(stores.data[0].id); setSelectedStoreId(stores.data[0].id); }
  }, [stores.data, storeId]);
  const rangeStart = period === "fy" ? `${year}-04-01` : startDate;
  const rangeEnd = period === "fy" ? `${year + 1}-03-31` : endDate;
  const validRange = !!storeId && !!rangeStart && !!rangeEnd && rangeStart <= rangeEnd;
  const statementParams = { storeId: storeId ?? 0, startDate: rangeStart, endDate: rangeEnd };
  const fyParams = { storeId: storeId ?? 0, startYear: year };
  const gstParams = { storeId, startDate: rangeStart, endDate: rangeEnd };
  const auditParams = { storeId, limit: 30 };
  const statement = useGetLedgerStatement(statementParams, { query: { enabled: !!me.data && validRange && period === "custom", queryKey: getGetLedgerStatementQueryKey(statementParams) } });
  const fyStatement = useGetFinancialYearLedger(fyParams, { query: { enabled: !!me.data && validRange && period === "fy", queryKey: getGetFinancialYearLedgerQueryKey(fyParams) } });
  const gst = useGetGstSummary(gstParams, { query: { enabled: !!me.data && validRange, queryKey: getGetGstSummaryQueryKey(gstParams) } });
  const audit = useListDeletedEntryAudit(auditParams, { query: { enabled: !!me.data && !!storeId, queryKey: getListDeletedEntryAuditQueryKey(auditParams) } });
  const active = period === "fy" ? fyStatement : statement;
  const ledger = active.data;
  const store = stores.data?.find(item => item.id === storeId);

  async function handleExport(type: "csv") {
    if (!validRange || !storeId) return;
    setExporting(type); setExportError("");
    try {
      const params = { storeId, startDate: rangeStart, endDate: rangeEnd };
      const result = await exportLedgerCsv(params, { credentials: "include", responseType: "text" } as RequestInit);
      if (typeof result !== "string") throw new Error(t("Export returned an unexpected format."));
      downloadText(result, `cash-chatter-ledger-${storeId}-${rangeStart}-to-${rangeEnd}.${type}`, "text/csv");
    } catch (err) {
      setExportError(err instanceof Error ? t(err.message) : t("Could not prepare the export. Please try again."));
    } finally { setExporting(null); }
  }

  async function handleExportPdf() {
    if (!ledger || !store) return;
    setExporting("pdf");
    setExportError("");
    try {
      await exportLedgerPdf({
        storeName: store.name,
        storeAddress: store.address ?? undefined,
        storeContact: store.contact ?? undefined,
        logoUrl: store.logoPath?.startsWith("/objects/")
          ? `/api/storage${store.logoPath}` : store.logoPath ?? undefined,
        periodLabel: `${fmtDate(rangeStart)} — ${fmtDate(rangeEnd)}`,
        openingBalance: ledger.openingBalance,
        inflows: ledger.inflows,
        outflows: ledger.outflows,
        closingBalance: ledger.closingBalance,
        lines: ledger.lines.map(line => ({
          ...line,
          account: ledgerAccountLabel(t, line.account),
        })),
      });
    } catch (err) {
      setExportError(err instanceof Error ? t(err.message) : t("Could not prepare the export. Please try again."));
    } finally {
      setExporting(null);
    }
  }

  const ledgerText = ledger && store ? [
    `Cash Chatter - ${store.name}`,
    t("Ledger statement"),
    `${fmtDate(rangeStart)} — ${fmtDate(rangeEnd)}`,
    "",
    `${t("Opening balance")}: ${formatBalance(ledger.openingBalance, value => currency(value))}`,
    `${t("Money in")}: ${currency(ledger.inflows)}`,
    `${t("Money out")}: ${currency(ledger.outflows)}`,
    `${t("Closing balance")}: ${formatBalance(ledger.closingBalance, value => currency(value))}`,
    "",
    t("Entries"),
    ...ledger.lines.map(line => [
      fmtDate(line.date),
      line.particulars || t("No description"),
      ledgerAccountLabel(t, line.account),
      line.voucherNumber,
      `${t("Debit")}: ${line.debit ? currency(line.debit) : "—"}`,
      `${t("Credit")}: ${line.credit ? currency(line.credit) : "—"}`,
      `${t("Running balance")}: ${formatBalance(line.balance, value => currency(value))}`,
    ].filter(Boolean).join(" · ")),
  ].join("\n") : "";
  const ledgerShareRows = (ledger?.lines ?? []).map(line => ({
    label: `${fmtDate(line.date)} · ${line.particulars || t("No description")}${line.voucherNumber ? ` · ${line.voucherNumber}` : ""}`,
    values: [
      ledgerAccountLabel(t, line.account),
      line.debit ? currency(line.debit) : "—",
      line.credit ? currency(line.credit) : "—",
      formatBalance(line.balance, value => currency(value)),
    ],
  }));

  return <div className="mx-auto max-w-[1540px] space-y-7 pb-10">
    <header className="flex flex-wrap items-end justify-between gap-6 border-b border-border pb-7">
      <div><p className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.2em] text-profit"><LibraryBig size={15} /> {t("Records / accounting")}</p>
        <h1 className="font-serif text-4xl tracking-tight sm:text-5xl">{t("The ledger")}<span className="text-profit">.</span></h1>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">{t("Your everyday entries, arranged for a clearer conversation with your accountant.")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <SummaryShareMenu
          triggerLabel={t("Share")}
          summaryTitle={t("Ledger statement")}
          storeName={store?.name ?? t("Store")}
          periodLabel={`${fmtDate(rangeStart)} — ${fmtDate(rangeEnd)}`}
          text={ledgerText}
          filename={`cash-chatter-ledger-${storeId ?? "store"}-${rangeStart}-to-${rangeEnd}.png`}
          eventName="ledger_shared"
          testId="menu-share-ledger"
          disabled={!ledger || active.isLoading || !validRange}
          metrics={ledger ? [
            { label: t("Opening balance"), value: formatBalance(ledger.openingBalance, value => currency(value)) },
            { label: t("Money in"), value: currency(ledger.inflows) },
            { label: t("Money out"), value: currency(ledger.outflows) },
            { label: t("Closing balance"), value: formatBalance(ledger.closingBalance, value => currency(value)) },
          ] : []}
          columns={[t("Account"), t("Debit"), t("Credit"), t("Running balance")]}
          rowHeaderLabel={t("Description")}
          rows={ledgerShareRows.length ? ledgerShareRows : [{ label: t("No entries in this period."), values: ["—", "—", "—", "—"] }]}
        />
        <button data-testid="button-export-ledger-pdf" type="button" disabled={!validRange || active.isLoading || !!exporting || !ledger} onClick={() => void handleExportPdf()} className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium hover:bg-secondary focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"><FileText size={16} />{exporting === "pdf" ? t("Preparing…") : t("PDF")}</button>
        <button data-testid="button-export-ledger-csv" type="button" disabled={!validRange || active.isLoading || !!exporting} onClick={() => handleExport("csv")} className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium hover:bg-secondary focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"><FileSpreadsheet size={16} />{exporting === "csv" ? t("Preparing…") : t("Download CSV")}</button>
      </div>
    </header>
    <p className="text-xs leading-relaxed text-muted-foreground">{t("The CSV opens in Excel with accountant-style columns. GST shown below is based on invoices issued during the period, not confirmed receipt of payment.")}</p>
    {exportError && <div role="alert" data-testid="status-ledger-export-error" className="border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{exportError}</div>}
    <section aria-label={t("Ledger filters")} className="grid gap-4 rounded-lg border border-border bg-card p-5 sm:grid-cols-2 xl:grid-cols-[minmax(200px,1.3fr)_minmax(190px,1fr)_minmax(170px,1fr)_minmax(170px,1fr)] xl:items-end">
      <label className="space-y-2"><span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">{t("Store")}</span><select data-testid="select-ledger-store" className={control} value={storeId ?? ""} onChange={e => { const id = Number(e.target.value); setStoreId(id); setSelectedStoreId(id); }} disabled={!stores.data?.length}><option value="" disabled>{t("Choose a store")}</option>{stores.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="space-y-2"><span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">{t("View by")}</span><select data-testid="select-ledger-period" className={control} value={period} onChange={e => setPeriod(e.target.value as "fy" | "custom")}><option value="fy">{t("Financial year · Apr–Mar")}</option><option value="custom">{t("Custom dates")}</option></select></label>
      {period === "fy" ? <label className="space-y-2"><span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">{t("Financial year")}</span><select data-testid="select-ledger-year" className={control} value={year} onChange={e => setYear(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => currentFy + 1 - i).map(y => <option key={y} value={y}>{t("FY {start}–{end}", { start: y, end: String(y + 1).slice(-2) })}</option>)}</select></label> : <><label className="space-y-2"><span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">{t("From")}</span><input data-testid="input-ledger-start" type="date" className={control} value={startDate} onChange={e => setStartDate(e.target.value)} /></label><label className="space-y-2"><span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">{t("To")}</span><input data-testid="input-ledger-end" type="date" className={control} value={endDate} onChange={e => setEndDate(e.target.value)} /></label></>}
      {period === "fy" && <div className="hidden border-l border-border pl-5 text-xs leading-relaxed text-muted-foreground xl:block">{t("1 Apr {year}", { year })}<br />{t("to 31 Mar {year}", { year: year + 1 })}</div>}
    </section>
    {!validRange && !!storeId && <p role="alert" className="text-sm text-destructive">{t("Choose a valid date range with the start on or before the end.")}</p>}
    {(me.isLoading || stores.isLoading || active.isLoading) && validRange ? <div aria-label={t("Loading ledger")} className="space-y-5"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[1,2,3,4].map(i => <div key={i} className="h-32 animate-pulse bg-secondary" />)}</div><div className="h-72 animate-pulse bg-secondary" /></div>
      : stores.isError || active.isError ? <div role="alert" className="rounded-lg border border-border bg-card p-8"><h2 className="font-serif text-2xl">{t("Records could not load.")}</h2><p className="mt-2 text-sm text-muted-foreground">{t("Check your connection and try again.")}</p><button data-testid="button-retry-ledger" onClick={() => { stores.refetch(); active.refetch(); }} className="mt-5 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"><RefreshCw size={15} /> {t("Retry")}</button></div>
      : !stores.data?.length ? <div className="rounded-lg border border-dashed border-border bg-card p-12 text-center"><h2 className="font-serif text-2xl">{t("A store starts the story.")}</h2><p className="mt-2 text-sm text-muted-foreground">{t("Add a store first to see its accounting records.")}</p><button onClick={() => navigate("/stores")} className="mt-5 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">{t("Go to stores")}</button></div>
      : ledger && <>
        <section aria-label={t("Cash flow overview")} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: msg("Opening balance"), value: ledger.openingBalance, side: true, detail: msg("At period start"), icon: LibraryBig, style: "bg-card" },
            { label: msg("Inflows"), value: ledger.inflows, detail: msg("Money received"), icon: ArrowDownLeft, style: "bg-card text-profit" },
            { label: msg("Outflows"), value: ledger.outflows, detail: msg("Money paid out"), icon: ArrowUpRight, style: "bg-card text-invest" },
            { label: msg("Closing balance"), value: ledger.closingBalance, side: true, icon: LibraryBig, style: "bg-primary text-primary-foreground" },
          ].map((item, i) => <div key={item.label} className={`min-h-36 rounded-lg border border-border p-5 sm:p-6 ${item.style}`}><div className="flex items-center justify-between"><p className={`text-[11px] font-bold uppercase tracking-[.14em] ${i === 3 ? "text-primary-foreground/70" : "text-muted-foreground"}`}>{t(item.label)}</p><item.icon size={18} strokeWidth={1.5} /></div><p data-testid={`text-ledger-${i}`} className="numeric mt-5 text-2xl font-semibold tracking-tight lg:text-3xl">{item.side ? formatBalance(item.value, value => currency(value)) : currency(item.value)}</p>{item.detail && <p className={`mt-2 text-xs ${i === 3 ? "text-primary-foreground/70" : "text-muted-foreground"}`}>{t(item.detail)}</p>}</div>)}
        </section>
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border p-5 sm:px-7 sm:py-6"><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-profit">{t("01 / Journal")}</p><h2 className="mt-2 font-serif text-2xl">{t("Account movements")}</h2></div><p className="text-xs text-muted-foreground">{fmtDate(rangeStart)} — {fmtDate(rangeEnd)} · {tn(ledger.lines.length, "{count} line", "{count} lines")}</p></div>
          {ledger.lines.length ? <>
            <div className="space-y-3 p-3 sm:p-5 md:hidden">
              {ledger.lines.map((line, index) => (
                <article key={`mobile-${line.voucherNumber}-${index}`} className="rounded-md border border-border bg-background p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words font-semibold leading-snug">{line.particulars || t("No description")}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">{fmtDate(line.date)}{line.voucherNumber ? ` · ${line.voucherNumber}` : ""}</p>
                    </div>
                  </div>
                  <p className="mt-3 text-sm text-muted-foreground">{t("Account")}: {ledgerAccountLabel(t, line.account)}</p>
                  <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
                    <div><dt className="text-xs text-muted-foreground">{t("Debit")}</dt><dd className="numeric mt-1 font-medium">{line.debit ? currency(line.debit) : "—"}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">{t("Credit")}</dt><dd className="numeric mt-1 font-medium">{line.credit ? currency(line.credit) : "—"}</dd></div>
                    <div className="col-span-2 border-t border-border pt-3"><dt className="text-xs text-muted-foreground">{t("Running balance")}</dt><dd className="numeric mt-1 font-semibold">{formatBalance(line.balance, value => currency(value))}</dd></div>
                  </dl>
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[1020px] table-fixed text-left text-sm">
                <colgroup><col className="w-[120px]" /><col className="w-[260px]" /><col className="w-[170px]" /><col className="w-[120px]" /><col className="w-[130px]" /><col className="w-[130px]" /><col className="w-[150px]" /></colgroup>
                <thead className="bg-secondary/60 text-[10px] uppercase tracking-[.14em] text-muted-foreground"><tr>
                  <th className="whitespace-nowrap px-4 py-4 font-semibold">{t("Date")}</th>
                  <th className="px-4 py-4 font-semibold">{t("Description")}</th>
                  <th className="px-4 py-4 font-semibold">{t("Account")}</th>
                  <th className="whitespace-nowrap px-4 py-4 font-semibold">{t("Voucher")}</th>
                  <th className="whitespace-nowrap px-4 py-4 text-right font-semibold">{t("Debit")}</th>
                  <th className="whitespace-nowrap px-4 py-4 text-right font-semibold">{t("Credit")}</th>
                  <th className="whitespace-nowrap px-4 py-4 text-right font-semibold">{t("Running balance")}</th>
                </tr></thead>
                <tbody className="divide-y divide-border/80">{ledger.lines.map((line, index) => (
                  <tr key={`${line.voucherNumber}-${ledgerAccountLabel(t, line.account)}-${index}`} className="hover:bg-secondary/40">
                    <td className="numeric whitespace-nowrap px-4 py-4 text-xs text-muted-foreground">{fmtDate(line.date)}</td>
                    <td className="break-words px-4 py-4 font-medium">{line.particulars || t("No description")}</td>
                    <td className="break-words px-4 py-4 text-sm text-muted-foreground">{ledgerAccountLabel(t, line.account)}</td>
                    <td className="numeric whitespace-nowrap px-4 py-4 text-xs">{line.voucherNumber || "—"}</td>
                    <td className="numeric whitespace-nowrap px-4 py-4 text-right">{line.debit ? currency(line.debit) : "—"}</td>
                    <td className="numeric whitespace-nowrap px-4 py-4 text-right">{line.credit ? currency(line.credit) : "—"}</td>
                    <td className="numeric whitespace-nowrap px-4 py-4 text-right font-semibold">{formatBalance(line.balance, value => currency(value))}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </> : <div className="px-7 py-14 text-center"><LibraryBig size={25} className="mx-auto text-profit" /><h3 className="mt-4 font-serif text-xl">{t("A quiet period.")}</h3><p className="mt-2 text-sm text-muted-foreground">{t("No journal movements in these dates. Try another period or add an entry in the cash book.")}</p></div>}
        </section>
      </>}
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)]">
      <section className="rounded-lg border border-border bg-card p-5 sm:p-7"><p className="text-[10px] font-bold uppercase tracking-[.18em] text-profit">{t("02 / Tax reference")}</p><h2 className="mt-2 font-serif text-2xl">{t("GST at a glance")}</h2>
        {gst.isLoading && validRange ? <div className="mt-6 h-24 animate-pulse bg-secondary" /> : gst.isError ? <div role="alert" className="mt-5 text-sm">{t("GST summary unavailable.")} <button className="underline" onClick={() => gst.refetch()}>{t("Retry")}</button></div> : gst.data ? <><div className="mt-6 grid gap-5 border-y border-border py-5 sm:grid-cols-3">{[{ name: msg("GST collected"), value: gst.data.taxCollected }, { name: msg("Explicit tax paid"), value: gst.data.taxPaid }, { name: msg("Net liability"), value: gst.data.netLiability }].map((item, i) => <div key={item.name}><p className="text-xs text-muted-foreground">{t(item.name)}</p><p data-testid={`text-gst-${i}`} className="numeric mt-2 text-xl font-semibold">{currency(item.value)}</p></div>)}</div><p className="mt-5 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><Info size={15} className="mt-0.5 shrink-0" />{t("Informational only, not a GST return or tax advice. Tax paid includes only amounts explicitly recorded in entries; confirm figures and eligibility with your accountant.")}</p></> : <p className="mt-5 text-sm text-muted-foreground">{t("Select a store and valid period to see tax figures.")}</p>}
      </section>
      <section className="rounded-lg border border-border bg-card p-5 sm:p-7"><p className="text-[10px] font-bold uppercase tracking-[.18em] text-profit">{t("03 / Record trail")}</p><h2 className="mt-2 font-serif text-2xl">{t("Deleted entries")}</h2><p className="mt-2 text-xs text-muted-foreground">{t("Recent deletions for this store, retained for review.")}</p>
        {audit.isLoading && !!storeId ? <div className="mt-5 space-y-2">{[1,2,3].map(i => <div key={i} className="h-16 animate-pulse bg-secondary" />)}</div> : audit.isError ? <div role="alert" className="mt-5 text-sm">{t("Audit history unavailable.")} <button className="underline" onClick={() => audit.refetch()}>{t("Retry")}</button></div> : audit.data?.length ? <ul className="mt-5 max-h-80 divide-y divide-border overflow-auto">{audit.data.map(record => <li key={record.id} className="flex items-start gap-3 py-4"><FileClock size={17} className="mt-0.5 shrink-0 text-muted-foreground" /><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{record.entryDescription}</p><p className="numeric mt-1 text-xs text-muted-foreground">{record.voucherNumber || t("Entry #{id}", { id: record.entryId })} · {t("Deleted {date}", { date: formatDateTime(record.createdAt) })}</p><p className="mt-1 text-xs text-muted-foreground">{t("By user #{id}", { id: record.actorUserId })}</p></div></li>)}</ul> : <div className="mt-6 rounded-md bg-secondary/60 p-6 text-center text-sm text-muted-foreground">{t("No deleted entries to review.")}</div>}
      </section>
    </div>
  </div>;
}