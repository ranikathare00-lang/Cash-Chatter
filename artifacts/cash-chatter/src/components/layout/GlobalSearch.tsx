import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  BarChart3, BookOpen, CircleHelp, Download, FileSpreadsheet, FileText, LibraryBig, Loader2, Receipt,
  ReceiptText, Search, Settings2, SearchX, TriangleAlert, type LucideIcon,
} from "lucide-react";
import { useGetMe, useListEntries, useListInvoices, getGetMeQueryKey, getListEntriesQueryKey, getListInvoicesQueryKey } from "@workspace/api-client-react";
import type { Invoice } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { exportInvoicePdf } from "@/lib/pdf-exports";
import { buildSavedInvoiceSnapshot, invoiceMatches, invoiceTotal } from "@/lib/invoice-snapshot";
import { msg, useI18n } from "@/i18n";
import { setSelectedStoreId } from "@/lib/active-store";

type Result = {
  id: string; group: "Go to / actions" | "Entry records" | "Invoice records"; title: string; detail: string; icon: LucideIcon;
  href?: string; run?: () => Promise<void>; store?: number;
};

const actions: { title: string; detail: string; icon: LucideIcon; href: string; words: string }[] = [
  { title: msg("Open entry search"), detail: msg("Go to Search entries page"), icon: Search, href: "/entries", words: "entries entry search find records transactions" },
  { title: msg("Create invoice"), detail: msg("Choose a cash book entry, then use Generate Bill"), icon: ReceiptText, href: "/cashbook", words: "invoice bill create new generate issue" },
  { title: msg("View invoices list"), detail: msg("Go to issued invoices"), icon: Receipt, href: "/invoices", words: "invoice invoices bills list issued" },
  { title: msg("Export report PDF - choose store and period"), detail: msg("Opens Reports; nothing downloads until you pick a store and period"), icon: Download, href: "/reports", words: "export download report pdf weekly monthly financial year" },
  { title: msg("Export report CSV - choose store and period"), detail: msg("Opens Reports; nothing downloads until you pick a store and period"), icon: FileSpreadsheet, href: "/reports", words: "export download report csv spreadsheet excel" },
  { title: msg("Reports"), detail: msg("Weekly, monthly and financial-year reports"), icon: FileText, href: "/reports", words: "reports report weekly monthly" },
  { title: msg("Analytics"), detail: msg("Open the Analytics page for trends"), icon: BarChart3, href: "/analytics", words: "analytics trends charts insights" },
  { title: msg("Ledger"), detail: msg("Accounting records"), icon: LibraryBig, href: "/ledger", words: "ledger accounting" },
  { title: msg("Help"), detail: msg("Open the Help page"), icon: CircleHelp, href: "/help", words: "help support guide how faq" },
  { title: msg("Settings"), detail: msg("Stores and reminders"), icon: Settings2, href: "/settings", words: "settings stores reminders preferences" },
];

export function GlobalSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, money: fmtMoney } = useI18n();
  const money = (n: number) => fmtMoney(n, 2);
  const [, navigate] = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const enabled = open && !!me.data;
  const params = { startDate: "0001-01-01", endDate: "9999-12-31", search: term || undefined };
  const entries = useListEntries(params, { query: { enabled: enabled && term.length > 0, queryKey: getListEntriesQueryKey(params) } });
  const invoices = useListInvoices(undefined, { query: { enabled, queryKey: getListInvoicesQueryKey(undefined) } });

  useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 200); return () => clearTimeout(t); }, [text]);
  useEffect(() => { if (open) { setText(""); setTerm(""); setActive(0); setActionError(""); } }, [open]);
  useEffect(() => { setActive(0); }, [term]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); onOpenChange(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpenChange]);

  const results = useMemo<Result[]>(() => {
    const q = term.toLowerCase();
    if (!q) return [];
    const out: Result[] = [];
    const tokens = q.split(/\s+/);
    for (const a of actions) {
      const hay = `${a.title} ${a.detail} ${t(a.title)} ${t(a.detail)} ${a.words}`.toLowerCase();
      if (tokens.every(t => hay.includes(t)) || tokens.some(t => t.length > 2 && a.words.split(" ").includes(t))) {
        out.push({ id: `a-${a.title}`, group: "Go to / actions", title: t(a.title), detail: t(a.detail), icon: a.icon, href: a.href });
      }
    }
    for (const e of entries.data ?? []) {
      out.push({
        id: `e-${e.id}`, group: "Entry records", title: e.description || t("Entry"), icon: BookOpen,
        detail: `${e.date} · ${e.storeName ?? t("Store #{id}", { id: e.storeId })} · ${money(e.total)}${e.voucherNumber ? ` · ${e.voucherNumber}` : ""}`,
        href: `/cashbook?storeId=${e.storeId}&date=${encodeURIComponent(e.date)}&entryId=${e.id}`, store: e.storeId,
      });
    }
    for (const i of invoices.data ?? []) {
      if (!invoiceMatches(i, q)) continue;
      const base = `${i.invoiceNumber} · ${i.customerName} · ${i.entryDate} · ${money(invoiceTotal(i))}`;
      out.push({ id: `i-${i.id}`, group: "Invoice records", title: t("Invoice {number}", { number: i.invoiceNumber }), detail: base, icon: Receipt, href: `/invoices?storeId=${i.storeId}&invoiceId=${i.id}`, store: i.storeId });
      out.push({
        id: `ip-${i.id}`, group: "Invoice records", title: t("Download PDF - {number}", { number: i.invoiceNumber }), detail: `${i.customerName} · ${i.storeName}`, icon: Download,
        run: () => exportInvoicePdf(buildSavedInvoiceSnapshot(i)),
      });
    }
    return out;
  }, [term, entries.data, invoices.data, t, money]);

  const loading = !!term && (me.isLoading || entries.isLoading || invoices.isLoading);
  const failed = !!term && (entries.isError || invoices.isError);

  const choose = async (r: Result) => {
    setActionError("");
    if (r.href) {
      if (r.store) setSelectedStoreId(r.store);
      onOpenChange(false);
      navigate(r.href);
    } else if (r.run) {
      setBusy(r.id);
      try { await r.run(); } catch (e) { setActionError(e instanceof Error ? e.message : t("Could not export PDF.")); }
      finally { setBusy(null); }
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === "Enter" && results[active]) { e.preventDefault(); void choose(results[active]); }
  };
  useEffect(() => { document.getElementById(`search-opt-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="dialog-global-search"
        onOpenAutoFocus={e => { e.preventDefault(); inputRef.current?.focus(); }}
        className="top-[10%] w-[calc(100vw-1.5rem)] max-w-2xl translate-y-0 gap-0 overflow-hidden border-border bg-card p-0 sm:rounded-none"
      >
        <DialogTitle className="sr-only">{t("Search Cash Chatter")}</DialogTitle>
        <DialogDescription className="sr-only">{t("Search entries, invoices and actions. Use arrow keys and Enter to choose a result.")}</DialogDescription>
        <div className="flex items-center gap-3 border-b border-border pl-4 pr-12">
          <Search size={17} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef} data-testid="input-global-search" value={text} onChange={e => setText(e.target.value)} onKeyDown={onKeyDown}
            role="combobox" aria-expanded={results.length > 0} aria-controls="global-search-list" aria-activedescendant={results[active] ? `search-opt-${active}` : undefined}
            placeholder={t("Search entries, invoices, reports, help…")} aria-label={t("Search")}
            className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-[min(60dvh,460px)] overflow-y-auto" aria-live="polite">
          {!term ? (
            <p className="px-5 py-10 text-center text-sm text-muted-foreground">{t("Search every store and date, all time. Try a description, voucher, invoice number, customer, amount, “reports” or “download PDF”.")}</p>
          ) : loading ? (
            <div aria-label={t("Searching")} className="space-y-2 p-3">{[1, 2, 3].map(i => <div key={i} className="h-12 animate-pulse bg-secondary" />)}</div>
          ) : (
            <>
              {failed && (
                <div role="alert" className="m-3 flex items-center gap-3 border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                  <TriangleAlert size={16} aria-hidden="true" /><span className="flex-1">{t("Entries or invoices could not load.")}</span>
                  <button type="button" data-testid="button-search-retry" onClick={() => { entries.refetch(); invoices.refetch(); }} className="font-semibold underline">{t("Retry")}</button>
                </div>
              )}
              {actionError && <div role="alert" className="m-3 border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{actionError}</div>}
              {results.length === 0 && !failed ? (
                <div className="px-5 py-10 text-center"><SearchX size={24} className="mx-auto text-muted-foreground" aria-hidden="true" /><p className="mt-3 text-sm font-semibold">{t("No results for “{term}”", { term })}</p><p className="mt-1 text-xs text-muted-foreground">{t("Try a shorter term, an invoice number, or a date like 2024-05-12.")}</p></div>
              ) : (
                <ul id="global-search-list" role="listbox" aria-label={t("Search results")} className="py-1">
                  {results.map((r, index) => {
                    const Icon = r.icon;
                    const showHead = index === 0 || results[index - 1].group !== r.group;
                    return (
                      <li key={r.id} role="presentation">
                        {showHead && <p className="px-4 pb-1 pt-3 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{t(r.group)}</p>}
                        <button
                          type="button" role="option" id={`search-opt-${index}`} aria-selected={index === active} data-testid={`result-search-${r.id}`}
                          onMouseMove={() => setActive(index)} onClick={() => void choose(r)} disabled={busy === r.id}
                          className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${index === active ? "bg-secondary" : ""}`}
                        >
                          {busy === r.id ? <Loader2 size={16} className="shrink-0 animate-spin" aria-hidden="true" /> : <Icon size={16} className="shrink-0 text-profit" aria-hidden="true" />}
                          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{busy === r.id ? t("Preparing PDF…") : r.title}</span><span className="block truncate text-xs text-muted-foreground">{r.detail}</span></span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
        <div className="hidden items-center gap-4 border-t border-border bg-secondary/50 px-4 py-2 text-[11px] text-muted-foreground sm:flex"><span>{t("↑↓ move")}</span><span>{t("Enter select")}</span><span>{t("Ctrl+K open")}</span></div>
      </DialogContent>
    </Dialog>
  );
}

export default GlobalSearch;
