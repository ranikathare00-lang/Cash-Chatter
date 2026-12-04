import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Search, ArrowUpDown, ArrowRight, RotateCcw, History } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  useGetMe, useListStores, useListCategories, useListEntries, useGetPeriodReport, useGetEntryAudit,
  getGetMeQueryKey, getListCategoriesQueryKey, getListEntriesQueryKey, getGetPeriodReportQueryKey, getGetEntryAuditQueryKey,
  type ListEntriesSortBy, type ListEntriesSortOrder,
} from "@workspace/api-client-react";
import { msg, useI18n } from "@/i18n";
import { setSelectedStoreId } from "@/lib/active-store";

const fields: { label: string; key: ListEntriesSortBy }[] = [
  { label: msg("Date"), key: "date" }, { label: msg("Store"), key: "store" },
  { label: msg("Cost"), key: "invest" }, { label: msg("Income"), key: "profit" },
  { label: msg("Total"), key: "total" }, { label: msg("Payment method"), key: "paymentMethod" },
  { label: msg("Category"), key: "category" },
];
const inputStyle = "h-10 w-full border border-border bg-card px-3 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary";
function EntryHistory({ entryId, voucher }: { entryId: number; voucher: string | null }) {
  const { t, tn, money: fmtMoney, date: fmtDate, dateTime: when } = useI18n();
  const money = (n: number) => fmtMoney(n, 2);
  const shortDate = (iso: string) => fmtDate(iso.slice(0, 10));
  const audit = useGetEntryAudit(entryId, { query: { queryKey: getGetEntryAuditQueryKey(entryId) } });
  return <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl max-h-[85dvh] overflow-y-auto border-border bg-card p-6 shadow-xl sm:p-8">
    <DialogHeader><p className="text-[11px] font-bold uppercase tracking-[.18em] text-profit">{t("Record trail")}</p><DialogTitle className="font-serif text-2xl">{t("Entry history")}</DialogTitle><DialogDescription>{voucher || t("Entry #{id}", { id: entryId })} · {t("Immutable changes to this entry, oldest first.")}</DialogDescription></DialogHeader>
    {audit.isLoading ? <div aria-label={t("Loading entry history")} className="mt-5 space-y-2">{[1,2,3].map(i => <div key={i} className="h-24 animate-pulse bg-secondary" />)}</div>
      : audit.isError ? <div role="alert" className="mt-5 text-sm">{t("History could not load.")} <button data-testid="button-retry-entry-audit" className="font-semibold underline" onClick={() => audit.refetch()}>{t("Retry")}</button></div>
      : !audit.data?.length ? <div className="mt-5 border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("No recorded changes for this entry yet.")}</div>
      : <ol className="mt-6 space-y-0 border-l border-border pl-5">{audit.data.map(record => <li key={record.id} className="relative border-b border-border py-4 last:border-0"><span className="absolute -left-[25px] top-5 size-2 rounded-full bg-profit" /><div className="flex flex-wrap items-baseline justify-between gap-2"><strong className="capitalize text-sm">{t(record.action)}</strong><time className="numeric text-xs text-muted-foreground">{when(record.createdAt)}</time></div><p className="mt-1 text-xs text-muted-foreground">{t("By user #{id}", { id: record.actorUserId })}</p>{record.action === "updated" && <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2"><div className="rounded-md bg-secondary p-3"><span className="font-bold uppercase tracking-wide text-muted-foreground">{t("Before")}</span><pre className="mt-2 whitespace-pre-wrap break-words font-sans">{JSON.stringify(record.oldValues ?? {}, null, 2)}</pre></div><div className="rounded-md bg-secondary p-3"><span className="font-bold uppercase tracking-wide text-muted-foreground">{t("After")}</span><pre className="mt-2 whitespace-pre-wrap break-words font-sans">{JSON.stringify(record.newValues ?? {}, null, 2)}</pre></div></div>}</li>)}</ol>}
  </DialogContent>;
}

export default function Entries() {
  const { t, tn, money: fmtMoney, date: fmtDate, dateTime: when } = useI18n();
  const money = (n: number) => fmtMoney(n, 2);
  const shortDate = (iso: string) => fmtDate(iso.slice(0, 10));
  const [, navigate] = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [storeId, setStoreId] = useState<number | undefined>();
  const [categoryId, setCategoryId] = useState<number | undefined>();
  const [date, setDate] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<ListEntriesSortBy>("date");
  const [sortOrder, setSortOrder] = useState<ListEntriesSortOrder>("desc");
  const [historyEntry, setHistoryEntry] = useState<{ id: number; voucher: string | null } | null>(null);
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: ["/entries/stores"] } });
  const categories = useListCategories(storeId ?? 0, { query: { enabled: !!storeId, queryKey: getListCategoriesQueryKey(storeId ?? 0) } });
  const allCategoryParams = { startDate: "0001-01-01", endDate: "9999-12-31" };
  const allCategories = useGetPeriodReport(allCategoryParams, {
    query: { enabled: !!me.data && !storeId, queryKey: getGetPeriodReportQueryKey(allCategoryParams) },
  });
  // Explicit range prevents the API's no-date default (today) from hiding older entries.
  const params = { storeId, categoryId, paymentMethod: paymentMethod || undefined, date: date || undefined, startDate: date ? undefined : "0001-01-01", endDate: date ? undefined : "9999-12-31", search: query || undefined, sortBy, sortOrder };
  const entries = useListEntries(params, { query: { enabled: !!me.data, queryKey: getListEntriesQueryKey(params) } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 250); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);
  function toggleSort(key: ListEntriesSortBy) {
    if (sortBy === key) setSortOrder(previous => previous === "asc" ? "desc" : "asc");
    else { setSortBy(key); setSortOrder(key === "date" ? "desc" : "asc"); }
  }
  function openDay(row: { id: number; storeId: number; date: string }) {
    setSelectedStoreId(row.storeId);
    navigate(`/cashbook?storeId=${row.storeId}&date=${encodeURIComponent(row.date)}&entryId=${row.id}`);
  }
  function categoryLabel(id: number | null) {
    if (id == null) return "Uncategorized";
    return categories.data?.find(c => c.id === id)?.name
      ?? allCategories.data?.categories.find(c => c.categoryId === id)?.name
      ?? t("Category #{id}", { id });
  }
  const hasFilters = !!(storeId || categoryId || paymentMethod || date || search);
  return <div className="space-y-6">
    <Dialog open={!!historyEntry} onOpenChange={open => { if (!open) setHistoryEntry(null); }}>{historyEntry && <EntryHistory key={historyEntry.id} entryId={historyEntry.id} voucher={historyEntry.voucher} />}</Dialog>
    <header className="border-b border-border pb-6"><p className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{t("Search & review")}</p><h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("Search entries")}</h1><p className="mt-2 text-sm text-muted-foreground">{t("Find any record by description, date, amount, category, payment method or store. Select a result to open that entry in the cash book.")}</p></header>
    <div className="border border-border bg-card p-4 sm:p-5">
      <div className="grid gap-3 md:grid-cols-[minmax(200px,1.5fr)_repeat(4,minmax(120px,1fr))_auto]">
        <label className="relative"><span className="sr-only">{t("Search entries")}</span><Search size={16} className="absolute left-3 top-3 text-muted-foreground"/><input ref={inputRef} data-testid="input-entries-search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("Description, date, amount, category, payment method, store · Ctrl+F")} className={`${inputStyle} pl-9`}/></label>
        <label><span className="sr-only">{t("Filter store")}</span><select data-testid="select-entries-store" className={inputStyle} value={storeId ?? ""} onChange={e => { const id = e.target.value ? Number(e.target.value) : undefined; setStoreId(id); if (id) setSelectedStoreId(id); setCategoryId(undefined); }}><option value="">{t("All stores")}</option>{stores.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label><span className="sr-only">{t("Filter category")}</span><select data-testid="select-entries-category" className={inputStyle} value={categoryId ?? ""} onChange={e => setCategoryId(e.target.value ? Number(e.target.value) : undefined)} disabled={!storeId || categories.isLoading}><option value="">{storeId ? t("All categories") : t("Choose store first")}</option>{categories.data?.filter(c => c.id != null).map(c => <option key={c.id} value={c.id!}>{c.name}</option>)}</select></label>
        <label><span className="sr-only">{t("Filter payment method")}</span><select data-testid="select-entries-payment" className={inputStyle} value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}><option value="">{t("All payment methods")}</option><option value="Cash">{t("Cash")}</option><option value="UPI">{t("UPI")}</option><option value="Bank">{t("Bank")}</option></select></label>
        <label><span className="sr-only">{t("Filter date")}</span><input data-testid="input-entries-date" aria-label={t("Filter date")} type="date" value={date} onChange={e => setDate(e.target.value)} className={inputStyle}/></label>
        <button data-testid="button-entries-reset" title={t("Clear filters")} disabled={!hasFilters} onClick={() => { setStoreId(undefined); setCategoryId(undefined); setDate(""); setPaymentMethod(""); setSearch(""); setQuery(""); }} className="flex h-10 items-center justify-center gap-2 border border-border px-3 text-sm hover:bg-secondary disabled:opacity-40"><RotateCcw size={15}/><span className="md:hidden">{t("Clear filters")}</span></button>
      </div>
    </div>
    {me.isLoading || stores.isLoading || entries.isLoading ? <div aria-label={t("Loading entries")} className="space-y-2">{[1,2,3,4,5].map(i => <div key={i} className="h-16 animate-pulse bg-secondary"/>)}</div> : stores.isError || entries.isError || categories.isError ? <div role="alert" className="border border-border bg-card p-8"><h2 className="font-semibold">{t("Entries could not load")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("Check your connection and try again.")}</p><button data-testid="button-retry-entries" onClick={() => { stores.refetch(); entries.refetch(); categories.refetch(); }} className="mt-4 bg-primary px-4 py-2 text-sm text-primary-foreground">{t("Retry")}</button></div> : !entries.data?.length ? <div className="border border-border bg-card px-6 py-16 text-center"><Search size={28} className="mx-auto text-muted-foreground"/><h2 className="mt-4 text-lg font-semibold">{t("No entries found")}</h2><p className="mt-2 text-sm text-muted-foreground">{hasFilters ? t("Try a different search or clear your filters.") : t("Transactions you add in the cash book will appear here.")}</p>{hasFilters && <button data-testid="button-entries-clear-empty" className="mt-4 font-semibold underline underline-offset-4" onClick={() => { setStoreId(undefined); setCategoryId(undefined); setDate(""); setPaymentMethod(""); setSearch(""); setQuery(""); }}>{t("Clear filters")}</button>}</div> : <>
      <div className="flex flex-wrap items-center justify-between gap-3"><p data-testid="text-entries-count" className="text-sm text-muted-foreground">{tn(entries.data.length, "{count} entry", "{count} entries")}</p><p className="text-xs text-muted-foreground">{t("Select a row to open that entry · History opens the audit trail")}</p></div>
       <div className="hidden overflow-x-auto border border-border bg-card md:block"><table className="w-full min-w-[1040px] border-collapse text-left text-sm"><thead className="bg-secondary/70"><tr>{fields.map(field => <th key={field.key} scope="col" className={`px-4 py-3 ${["cost","profit","total"].includes(field.key) ? "text-right" : ""}`}><button data-testid={`button-sort-${field.key}`} aria-sort={sortBy === field.key ? sortOrder === "asc" ? "ascending" : "descending" : "none"} onClick={() => toggleSort(field.key)} className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider hover:text-primary">{t(field.label)}<ArrowUpDown size={12} className={sortBy === field.key ? "text-foreground" : "text-muted-foreground/50"}/></button></th>)}<th className="px-4 py-3 text-[11px] uppercase tracking-wider text-muted-foreground">{t("Voucher / edited")}</th><th className="px-4 py-3"><span className="sr-only">{t("Actions")}</span></th></tr></thead><tbody>{entries.data.map(row => <tr key={row.id} data-testid={`row-entry-${row.id}`} onClick={() => openDay(row)} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openDay(row); } }} tabIndex={0} aria-label={t("Open cash book day for {name}", { name: row.description })} className="cursor-pointer border-t border-border/80 transition-colors hover:bg-secondary/60 focus:bg-secondary focus:outline-none"><td className="numeric whitespace-nowrap px-4 py-4 text-xs">{shortDate(row.date)}</td><td className="max-w-48 truncate px-4 py-4"><span className="font-semibold">{row.storeName ?? stores.data?.find(s => s.id === row.storeId)?.name ?? t("Store #{id}", { id: row.storeId })}</span><span className="mt-0.5 block truncate text-xs text-muted-foreground">{row.description}</span></td><td className="numeric px-4 py-4 text-right text-invest">{money(row.invest)}</td><td className={`numeric px-4 py-4 text-right ${row.profit < 0 ? "text-destructive" : "text-profit"}`}>{money(row.profit)}</td><td className="numeric px-4 py-4 text-right font-semibold text-net">{money(row.total)}</td><td className="px-4 py-4">{t(row.paymentMethod)}</td><td className="px-4 py-4 text-muted-foreground">{categoryLabel(row.categoryId)}</td><td className="px-4 py-4"><span className="numeric block text-xs font-semibold">{row.voucherNumber || "—"}</span><span className="mt-1 block whitespace-nowrap text-[11px] text-muted-foreground">{t("Edited {date}", { date: when(row.updatedAt) })}</span></td><td className="whitespace-nowrap px-4 py-4"><button data-testid={`button-entry-history-${row.id}`} type="button" onClick={e => { e.stopPropagation(); setHistoryEntry({ id: row.id, voucher: row.voucherNumber }); }} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1.5 text-xs hover:bg-secondary focus-visible:ring-2 focus-visible:ring-primary"><History size={13}/> {t("History")}</button><ArrowRight size={15} className="ml-3 inline-block"/></td></tr>)}</tbody></table></div>
       <div className="space-y-2 md:hidden">{entries.data.map(row => <div key={row.id} className="border border-border bg-card p-4"><button type="button" data-testid={`card-entry-${row.id}`} onClick={() => openDay(row)} className="w-full text-left"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="numeric text-xs text-muted-foreground">{shortDate(row.date)}</p><h2 className="mt-1 truncate font-semibold">{row.description}</h2><p className="mt-1 text-xs text-muted-foreground">{row.storeName ?? stores.data?.find(s => s.id === row.storeId)?.name ?? t("Store #{id}", { id: row.storeId })} · {categoryLabel(row.categoryId)} · {t(row.paymentMethod)}</p></div><ArrowRight size={16} className="mt-1 shrink-0"/></div><div className="mt-4 grid grid-cols-3 gap-2 border-t border-border pt-3 text-xs"><div><span className="text-muted-foreground">{t("Cost")}</span><p className="numeric mt-1 text-invest">{money(row.invest)}</p></div><div><span className="text-muted-foreground">{t("Profit")}</span><p className={`numeric mt-1 ${row.profit < 0 ? "text-destructive" : "text-profit"}`}>{money(row.profit)}</p></div><div><span className="text-muted-foreground">{t("Total")}</span><p className="numeric mt-1 font-semibold text-net">{money(row.total)}</p></div></div></button><div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3 text-xs"><span className="text-muted-foreground"><strong className="numeric text-foreground">{row.voucherNumber || t("No voucher")}</strong><span className="block mt-1">{t("Edited {date}", { date: when(row.updatedAt) })}</span></span><button data-testid={`button-entry-history-mobile-${row.id}`} type="button" onClick={() => setHistoryEntry({ id: row.id, voucher: row.voucherNumber })} className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-2 font-medium"><History size={14}/> {t("History")}</button></div></div>)}</div>
    </>}
  </div>;
}