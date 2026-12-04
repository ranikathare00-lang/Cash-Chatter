import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, BookOpen, FileText, LayoutDashboard, Plus, RotateCcw, Trash2, Pencil } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PublicLanguageBar } from "@/components/LanguageSelect";
import { useI18n } from "@/i18n";
import { calculateDemoTotals, createDemoEntries, parseDemoEntries, type DemoEntry } from "@/lib/demo-data";

const DEMO_STORAGE_KEY = "cash-chatter:demo-data:v1";
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

function readDemoEntries(): DemoEntry[] {
  try { return parseDemoEntries(localStorage.getItem(DEMO_STORAGE_KEY), today()); }
  catch { return createDemoEntries(today()); }
}

type DemoPage = "overview" | "cashbook" | "ledger" | "reports" | "invoice";

export default function DemoMode() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const [entries, setEntries] = useState<DemoEntry[]>(readDemoEntries);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [page, setPage] = useState<DemoPage>("overview");
  const [editing, setEditing] = useState<DemoEntry | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [type, setType] = useState<"income" | "expense">("income");
  const [amount, setAmount] = useState("");
  const [party, setParty] = useState("");
  const [date, setDate] = useState(today());
  const [paymentMethod, setPaymentMethod] = useState<DemoEntry["paymentMethod"]>("Cash");

  useEffect(() => {
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(entries));
      setStorageAvailable(true);
    } catch {
      setStorageAvailable(false);
    }
  }, [entries]);

  const currency = useMemo(() => new Intl.NumberFormat(undefined, { style: "currency", currency: "INR" }), []);
  const totals = useMemo(() => calculateDemoTotals(entries), [entries]);

  const resetForm = () => {
    setEditing(null);
    setDescription("");
    setType("income");
    setAmount("");
    setParty("");
    setDate(today());
    setPaymentMethod("Cash");
    setFormOpen(false);
  };

  const openEdit = (entry: DemoEntry) => {
    setEditing(entry);
    setDescription(entry.description);
    setType(entry.type);
    setAmount(String(entry.amount));
    setParty(entry.party);
    setDate(entry.date);
    setPaymentMethod(entry.paymentMethod);
    setFormOpen(true);
  };

  const saveDemoEntry = (event: FormEvent) => {
    event.preventDefault();
    const value = Number(amount);
    if (!description.trim() || !Number.isFinite(value) || value <= 0 || (paymentMethod === "Credit" && !party.trim())) return;
    const next: DemoEntry = {
      id: editing?.id ?? Date.now(),
      description: description.trim(),
      type,
      amount: value,
      amountDue: paymentMethod === "Credit" ? value : 0,
      party: party.trim(),
      paymentMethod,
      date,
    };
    setEntries(current => editing ? current.map(entry => entry.id === editing.id ? next : entry) : [...current, next]);
    resetForm();
  };

  const removeDemoEntry = (id: number) => setEntries(current => current.filter(entry => entry.id !== id));
  const resetDemo = () => {
    setEntries(createDemoEntries(today()));
    resetForm();
    setPage("overview");
  };
  const navItems: { key: DemoPage; label: string; icon: typeof LayoutDashboard }[] = [
    { key: "overview", label: t("Overview"), icon: LayoutDashboard },
    { key: "cashbook", label: t("Cash Book"), icon: BookOpen },
    { key: "ledger", label: t("Ledger"), icon: FileText },
    { key: "reports", label: t("Reports"), icon: FileText },
    { key: "invoice", label: t("Invoices"), icon: FileText },
  ];

  return (
    <div className="min-h-[100dvh] bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 px-4 pb-3 pt-[calc(.5rem+env(safe-area-inset-top))] backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center border border-primary font-serif text-xl text-primary">C</div>
            <div className="min-w-0"><p className="truncate font-serif text-lg font-semibold">Cash Chatter</p><p className="truncate text-xs text-muted-foreground">{t("Demo shop")}: {t("Corner Shop")}</p></div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <PublicLanguageBar testId="select-language-demo" />
            <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={() => navigate("/login")}><ArrowLeft size={16}/><span className="hidden sm:inline">{t("Sign in")}</span></Button>
          </div>
        </div>
        <div className="mx-auto mt-3 flex max-w-6xl flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          <span>{t(storageAvailable ? "Demo mode: sample data only. Changes stay in this browser and never touch a customer account." : "Demo data is temporary for this visit because browser storage is unavailable.")}</span>
          <Button type="button" variant="ghost" className="min-h-10 gap-1 px-2 text-xs" onClick={resetDemo}><RotateCcw size={14}/>{t("Reset sample data")}</Button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-5 sm:px-6 md:pb-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t("Demo shop")}</p><h1 className="mt-1 text-3xl font-bold">{t(navItems.find(item => item.key === page)?.label ?? "Overview")}</h1></div>
          <Button type="button" className="min-h-12 gap-2" onClick={() => { resetForm(); setFormOpen(true); }}><Plus size={18}/>{t("Add demo entry")}</Button>
        </div>

        <nav aria-label={t("Demo pages")} className="grid grid-cols-5 border border-border bg-card">
          {navItems.map(({ key, label, icon: Icon }) => (
            <button key={key} type="button" aria-current={page === key ? "page" : undefined} onClick={() => setPage(key)} className={`flex min-h-12 flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold sm:flex-row sm:text-sm ${page === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"}`}>
              <Icon size={17} aria-hidden="true"/><span className="truncate">{label}</span>
            </button>
          ))}
        </nav>

        {page === "overview" && (
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              [t("Income / Money In"), totals.income, "text-profit"],
              [t("Cost / Expenses"), totals.cost, "text-invest"],
              [t("Profit"), totals.profit, "text-primary"],
              [t("Closing balance"), totals.closing, "text-foreground"],
            ].map(([label, value, color]) => <article key={String(label)} className="border border-border bg-card p-5"><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{label}</p><p className={`numeric mt-3 text-2xl font-bold ${color}`}>{currency.format(Number(value))}</p></article>)}
            <div className="border border-border bg-card p-5 sm:col-span-2 lg:col-span-4">
              <div className="flex flex-wrap justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t("Outstanding balances")}</p><p className="mt-2 text-sm">{t("Customer receivable")}: <strong className="numeric">{currency.format(totals.receivable)}</strong></p></div><p className="self-end text-sm">{t("Supplier payable")}: <strong className="numeric">{currency.format(totals.payable)}</strong></p></div>
            </div>
          </section>
        )}

        {page === "reports" && <section className="grid gap-3 sm:grid-cols-3">{[[t("Income / Money In"), totals.income], [t("Cost / Expenses"), totals.cost], [t("Profit"), totals.profit]].map(([label, value]) => <article key={String(label)} className="border border-border bg-card p-5"><p className="text-sm text-muted-foreground">{label}</p><p className="numeric mt-3 text-2xl font-semibold">{currency.format(Number(value))}</p></article>)}</section>}
        {page === "ledger" && <section className="border border-border bg-card p-4"><div className="mb-3 flex items-center gap-2"><BookOpen size={17}/><h2 className="font-semibold">{t("Journal preview")}</h2></div><p className="mb-4 text-sm text-muted-foreground">{t("Sample money-in and money-out records. Demo edits stay local.")}</p>{entries.map(entry => <div key={entry.id} className="grid grid-cols-[1fr_auto_auto] gap-3 border-t border-border py-3 text-sm"><span className="min-w-0 truncate">{entry.description}</span><span className="numeric whitespace-nowrap">{entry.type === "income" ? currency.format(entry.amount) : "—"}</span><span className="numeric whitespace-nowrap">{entry.type === "expense" ? currency.format(entry.amount) : "—"}</span></div>)}</section>}
        {page === "invoice" && <section className="mx-auto max-w-xl border border-border bg-card p-6"><div className="flex items-start justify-between gap-3 border-b border-border pb-4"><div><p className="font-serif text-xl font-semibold">Cash Chatter</p><p className="mt-1 text-sm">{t("Corner Shop")}</p></div><p className="text-sm font-semibold">{t("Invoice")} · DEMO-001</p></div><p className="mt-4 text-sm">{t("Customer")}: {entries.find(entry => entry.amountDue > 0)?.party || t("Sample customer")}</p><div className="mt-4 flex justify-between border-y border-border py-3 text-sm"><span>{t("Sample sale")}</span><strong className="numeric">{currency.format(750)}</strong></div><div className="mt-4 text-right font-semibold">{t("Amount due")}: {currency.format(750)}</div><p className="mt-5 text-center text-xs text-muted-foreground">{t("Preview only — no invoice is issued from demo mode.")}</p></section>}

        {page === "cashbook" && <EntryList entries={entries} currency={currency} t={t} onEdit={openEdit} onDelete={removeDemoEntry}/>}
        {page === "overview" && <EntryList entries={entries.slice(-4).reverse()} currency={currency} t={t} onEdit={openEdit} onDelete={removeDemoEntry}/>}
      </main>

      {formOpen && (
        <div className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/45 p-4">
          <form onSubmit={saveDemoEntry} className="w-full max-w-md space-y-4 rounded-lg border border-border bg-card p-5 shadow-xl">
            <div><h2 className="text-xl font-bold">{t(editing ? "Edit demo entry" : "Add demo entry")}</h2><p className="mt-1 text-xs text-muted-foreground">{t("This only changes the sample data in this browser.")}</p></div>
            <div className="grid grid-cols-2 gap-2">
              {(["income", "expense"] as const).map(next => <button key={next} type="button" aria-pressed={type === next} onClick={() => setType(next)} className={`min-h-11 rounded-md border px-3 text-sm font-semibold ${type === next ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{t(next === "income" ? "Money In (+)" : "Money Out (−)")}</button>)}
            </div>
            <div className="space-y-2"><Label htmlFor="demo-description">{t("Description")}</Label><Input id="demo-description" autoFocus className="min-h-11 text-base" required maxLength={120} value={description} onChange={event => setDescription(event.target.value)}/></div>
            <div className="space-y-2"><Label htmlFor="demo-amount">{t("Amount")} (₹)</Label><Input id="demo-amount" type="number" min="0.01" step="0.01" inputMode="decimal" className="min-h-11 text-base" required value={amount} onChange={event => setAmount(event.target.value)}/></div>
            <div className="space-y-2"><Label htmlFor="demo-party">{t(type === "income" ? "Customer" : "Supplier")}</Label><Input id="demo-party" className="min-h-11 text-base" value={party} onChange={event => setParty(event.target.value)}/></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2"><Label htmlFor="demo-date">{t("Date")}</Label><Input id="demo-date" type="date" className="min-h-11 text-base" required value={date} onChange={event => setDate(event.target.value)}/></div>
              <div className="space-y-2"><Label htmlFor="demo-payment">{t("Payment method")}</Label><select id="demo-payment" className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-base" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value as DemoEntry["paymentMethod"])}>{["Cash","UPI","Bank","Credit"].map(value => <option key={value}>{value}</option>)}</select></div>
            </div>
            {paymentMethod === "Credit" && <p className="text-xs text-amber-900">{t("This entry adds an amount due in the demo only.")}</p>}
            <div className="flex justify-end gap-2 border-t border-border pt-3"><Button type="button" variant="outline" className="min-h-11" onClick={resetForm}>{t("Cancel")}</Button><Button type="submit" className="min-h-11">{t("Save demo entry")}</Button></div>
          </form>
        </div>
      )}
    </div>
  );
}

function EntryList({ entries, currency, t, onEdit, onDelete }: {
  entries: DemoEntry[];
  currency: Intl.NumberFormat;
  t: (key: string) => string;
  onEdit: (entry: DemoEntry) => void;
  onDelete: (id: number) => void;
}) {
  return (
    <section className="space-y-2">
      {entries.map(entry => (
        <article key={entry.id} className="border border-border bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><h2 className="truncate font-semibold">{entry.description}</h2><p className="mt-1 text-xs text-muted-foreground">{entry.date} · {t(entry.paymentMethod)} · {entry.party}</p></div>
            <div className="shrink-0 text-right"><p className="numeric whitespace-nowrap font-bold">{currency.format(entry.amount)}</p><span className={`text-xs font-semibold ${entry.type === "income" ? "text-profit" : "text-invest"}`}>{t(entry.type === "income" ? "Money In" : "Money Out")}</span></div>
          </div>
          {entry.amountDue > 0 && <p className="mt-2 inline-flex rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">{t("Unpaid")}: {currency.format(entry.amountDue)}</p>}
          <div className="mt-3 flex justify-end gap-2 border-t border-border pt-2">
            <Button type="button" variant="ghost" className="min-h-11 gap-2" onClick={() => onEdit(entry)}><Pencil size={15}/>{t("Edit")}</Button>
            <Button type="button" variant="ghost" className="min-h-11 gap-2 text-destructive" onClick={() => onDelete(entry.id)}><Trash2 size={15}/>{t("Delete")}</Button>
          </div>
        </article>
      ))}
    </section>
  );
}
