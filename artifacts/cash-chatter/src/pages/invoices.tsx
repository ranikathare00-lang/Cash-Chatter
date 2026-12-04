import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { ArrowLeft, Download, FileText, Printer, ReceiptText } from "lucide-react";
import {
  useGetMe,
  useListStores,
  useListInvoices,
  useListEntries,
  useListPaymentQrOptions,
  useCreateInvoice,
  getGetMeQueryKey,
  getListStoresQueryKey,
  getListInvoicesQueryKey,
  getListEntriesQueryKey,
  getListPaymentQrOptionsQueryKey,
} from "@workspace/api-client-react";
import type { Invoice } from "@workspace/api-client-react";
import { DocumentLineItemsTable, LineItemsEditor } from "@/components/documents/LineItemsEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";
import { exportElementPdf } from "@/lib/html-pdf";
import { invoiceLogoUrl as logoUrl } from "@/lib/invoice-snapshot";
import {
  documentLineItemInputs,
  documentLineItemsMatch,
  documentLineTotal,
  documentSubtotalCents,
  makeDocumentLineItem,
  type DocumentLineItemDraft,
} from "@/lib/document-items";

const objectUrl = (path: string) => path.startsWith("/objects/") ? `/api/storage${path}` : path;
const roundedMoney = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

export default function Invoices() {
  const { t, rich, currency: money, date: fmtDate } = useI18n();
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const query = new URLSearchParams(useSearch());
  const entryId = Number(query.get("entryId"));
  const queryStore = Number(query.get("storeId"));
  const date = query.get("date") || "";
  const invoiceId = Number(query.get("invoiceId"));
  const handledInvoice = useRef(0);
  const invoiceRef = useRef<HTMLDivElement>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [taxEnabled, setTaxEnabled] = useState(false);
  const [taxRate, setTaxRate] = useState("18");
  const [includeQr, setIncludeQr] = useState(false);
  const [qrOptionId, setQrOptionId] = useState(0);
  const [items, setItems] = useState<DocumentLineItemDraft[]>([makeDocumentLineItem()]);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [issued, setIssued] = useState<Invoice | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: getListStoresQueryKey() } });
  const storeId = Number.isInteger(queryStore) && queryStore > 0 ? queryStore : getSelectedStoreId() ?? undefined;
  useEffect(() => { if (queryStore && queryStore > 0) setSelectedStoreId(queryStore); }, [queryStore]);
  const invoices = useListInvoices(storeId ? { storeId } : undefined, {
    query: { enabled: !!me.data, queryKey: getListInvoicesQueryKey(storeId ? { storeId } : undefined) },
  });
  const entries = useListEntries({ storeId, date }, {
    query: { enabled: !!me.data && !!entryId && !!storeId && !!date, queryKey: getListEntriesQueryKey({ storeId, date }) },
  });
  const qrOptions = useListPaymentQrOptions({ query: { enabled: !!me.data, queryKey: getListPaymentQrOptionsQueryKey() } });
  const create = useCreateInvoice();
  const entry = entries.data?.find(item => item.id === entryId);
  const activeInvoice = issued || selectedInvoice;
  const store = stores.data?.find(item => item.id === (activeInvoice?.storeId || storeId));
  const existing = invoices.data?.find(item => item.entryId === entryId);
  const selectedQr = qrOptions.data?.find(option => option.id === qrOptionId);
  const rate = taxEnabled ? Number(taxRate) : 0;
  const entrySubtotal = entry ? roundedMoney(Number(entry.invest) + Number(entry.profit)) : 0;

  useEffect(() => {
    if (!entry) return;
    setItems([makeDocumentLineItem(entry.description, String(entrySubtotal))]);
  }, [entry?.id]);

  useEffect(() => {
    if (!invoiceId) { handledInvoice.current = 0; return; }
    if (handledInvoice.current === invoiceId || !invoices.data) return;
    const found = invoices.data.find(item => item.id === invoiceId);
    setIssued(null);
    if (found) { handledInvoice.current = invoiceId; setSelectedInvoice(found); setError(""); }
    else if (!invoices.isFetching) { handledInvoice.current = invoiceId; setSelectedInvoice(null); setError(t("That invoice could not be found for this store.")); }
  }, [invoiceId, invoices.data, invoices.isFetching, t]);

  const subtotalCents = documentSubtotalCents(items);
  const lineItemInputs = documentLineItemInputs(items);
  const itemSubtotal = subtotalCents == null ? 0 : subtotalCents / 100;
  const previewSubtotal = activeInvoice?.amount ?? itemSubtotal;
  const previewTaxRate = activeInvoice ? activeInvoice.taxRate ?? 0 : rate;
  const previewTax = activeInvoice?.taxAmount ?? roundedMoney(previewSubtotal * previewTaxRate / 100);
  const previewTotal = activeInvoice?.totalAmount ?? roundedMoney(previewSubtotal + previewTax);
  const liveAmountPaid = entry ? (entry.paymentMethod as string) === "Credit" ? 0 : Number(entry.total) : null;
  const amountPaid = activeInvoice ? activeInvoice.amountPaid : liveAmountPaid;
  const amountDue = activeInvoice ? activeInvoice.amountDue : amountPaid == null ? null : roundedMoney(Math.max(0, previewTotal - amountPaid));
  const itemsMatch = !!entry && documentLineItemsMatch(items, entrySubtotal);
  const qr = activeInvoice ? activeInvoice.paymentQr : includeQr ? selectedQr : null;
  const paymentQrKindLabel = (kind: "upi" | "image" | "link") =>
    kind === "upi" ? t("UPI ID") : kind === "image" ? t("Uploaded QR image") : t("Payment link");
  const qrAmount = amountDue ?? 0;
  const qrReady = !qr || qr.kind === "image" || !!qrDataUrl;
  const qrText = qr?.kind === "upi"
    ? `upi://pay?${new URLSearchParams({
        pa: qr.value,
        pn: activeInvoice?.storeName ?? store?.name ?? "",
        ...(qrAmount > 0 ? { am: qrAmount.toFixed(2) } : {}),
        cu: "INR",
        ...(activeInvoice?.invoiceNumber ? { tn: activeInvoice.invoiceNumber } : { tn: "Invoice payment" }),
      })}`
    : qr?.kind === "link" ? qr.value : "";
  const logoPath = activeInvoice ? activeInvoice.storeLogoPath : store?.logoPath;
  const printableItems = useMemo(() => {
    if (activeInvoice?.items?.length) return activeInvoice.items;
    if (activeInvoice) return [{
      description: activeInvoice.entryDescription,
      quantity: 1,
      unitPrice: activeInvoice.amount,
      lineTotal: activeInvoice.amount,
    }];
    return items.flatMap(item => {
      const lineTotal = documentLineTotal(item);
      if (lineTotal == null || !item.description.trim()) return [];
      return [{ description: item.description.trim(), quantity: Number(item.quantity),
        unitPrice: Math.round(Number(item.unitPrice) * 100) / 100, lineTotal }];
    });
  }, [activeInvoice, items]);

  useEffect(() => {
    let current = true;
    setQrDataUrl("");
    if (!qrText || qr?.kind === "image") return;
    void QRCode.toDataURL(qrText, { errorCorrectionLevel: "M", margin: 2, width: 280 })
      .then(url => { if (current) setQrDataUrl(url); })
      .catch(() => { if (current) setError(t("Could not render this payment QR. The payment link is still available.")); });
    return () => { current = false; };
  }, [qrText, qr?.kind, t]);

  const download = async (invoice: Invoice) => {
    if (!invoiceRef.current) return;
    setExporting(true);
    setError("");
    try {
      await exportElementPdf(invoiceRef.current, `cash-chatter-${invoice.invoiceNumber}.pdf`, 2);
    } catch (cause) {
      setError(cause instanceof Error ? t(cause.message) : t("Could not export PDF."));
    } finally { setExporting(false); }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!entry || !customerName.trim() || !itemsMatch || !lineItemInputs ||
      (taxEnabled && (!Number.isFinite(rate) || rate < 0 || rate > 100)) ||
      (includeQr && !selectedQr)) return;
    setError("");
    create.mutate({
      entryId: entry.id,
      data: {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || null,
        taxRate: taxEnabled ? rate : null,
        items: lineItemInputs,
        qrOptionId: includeQr ? qrOptionId : undefined,
      },
    }, {
      onSuccess: invoice => {
        setIssued(invoice);
        setSelectedInvoice(null);
        void client.invalidateQueries({ queryKey: getListInvoicesQueryKey(storeId ? { storeId } : undefined) });
        void client.invalidateQueries({ queryKey: getListStoresQueryKey() });
      },
      onError: () => setError(t("Could not issue this invoice. Check the item total, QR selection and entry, then try again.")),
    });
  };

  if (me.isLoading || (me.data && (stores.isLoading || invoices.isLoading))) return <div className="min-h-[100dvh] mx-auto max-w-6xl p-6 space-y-5"><div className="h-10 w-56 bg-secondary animate-pulse"/><div className="grid md:grid-cols-2 gap-5"><div className="h-96 bg-secondary animate-pulse"/><div className="h-96 bg-secondary animate-pulse"/></div></div>;
  if (!me.data) return null;

  return <main className="min-h-[100dvh] bg-background px-4 py-8 sm:px-8 sm:py-12">
    <div className="max-w-6xl mx-auto">
      <button data-testid="button-back-cashbook" onClick={() => navigate("/cashbook")} className="print:hidden inline-flex min-h-11 gap-2 items-center font-sans text-xs text-muted-foreground hover:text-foreground mb-9"><ArrowLeft size={15}/> {t("Cash Book").toUpperCase()}</button>
      <header className="print:hidden border-b border-border pb-7 mb-8"><p className="font-sans text-[11px] tracking-[.22em] uppercase text-profit mb-3">{t("Records / billing")}</p><h1 className="text-4xl sm:text-5xl font-semibold tracking-tight">{t("Invoices")}<span className="text-profit">.</span></h1><p className="text-muted-foreground mt-3">{t("Turn a recorded entry into a bill you can keep, print and share.")}</p></header>
      {error && <div role="alert" className="print:hidden border border-destructive/40 bg-destructive/5 text-destructive text-sm p-4 mb-5">{error}</div>}
      {(invoices.isError || stores.isError) && <div className="print:hidden border border-destructive/30 p-5 mb-5">{t("Could not load invoice records.")} <Button variant="outline" onClick={() => { invoices.refetch(); stores.refetch(); }}>{t("Retry")}</Button></div>}
      <div className="grid lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-6 items-start">
        <section className="print:hidden space-y-6">
          {entryId > 0 ? <div className="bg-card border border-border p-5 sm:p-7">
            <div className="flex items-center justify-between"><span className="font-sans text-xs text-muted-foreground uppercase tracking-widest">{t("01 / Issue invoice")}</span><ReceiptText size={20} className="text-profit"/></div>
            {entries.isLoading ? <div className="h-44 bg-secondary animate-pulse mt-6"/> : entries.isError ? <div className="mt-6 text-destructive">{t("Could not load the entry.")} <button className="underline" onClick={() => entries.refetch()}>{t("Retry")}</button></div> : !entry ? <div className="mt-6 text-sm text-muted-foreground">{t("Entry not found for this store and date. Return to the cash book and choose Generate Bill on an entry.")}</div> : <>
              <div className="border-y border-border py-4 my-6 flex justify-between gap-3"><div><p className="font-semibold">{entry.description}</p><p className="font-sans text-xs text-muted-foreground mt-1"><span className="numeric">{entry.date}</span> · {t(entry.paymentMethod)}</p></div><strong className="numeric">{money(entrySubtotal)}</strong></div>
              {existing || issued ? <div className="bg-secondary p-4 text-sm">{rich("This entry has an issued invoice: {number}. Select it below to view or export.", { number: <strong className="font-mono">{(issued || existing)?.invoiceNumber}</strong> })}</div> : <form onSubmit={submit} className="space-y-5">
                <div><label htmlFor="customer-name" className="block text-xs font-sans uppercase tracking-wider mb-2">{t("Customer name")} <span className="text-destructive">*</span></label><Input id="customer-name" data-testid="input-customer-name" value={customerName} onChange={event => setCustomerName(event.target.value)} required maxLength={120} placeholder={t("Name on the invoice")}/></div>
                <div><label htmlFor="customer-phone" className="block text-xs font-sans uppercase tracking-wider mb-2">{t("Phone")} <span className="text-muted-foreground normal-case">{t("(optional)")}</span></label><Input id="customer-phone" data-testid="input-customer-phone" value={customerPhone} onChange={event => setCustomerPhone(event.target.value)} type="tel" placeholder={t("Customer contact")} className="numeric"/></div>
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">{t("Item subtotal must match the linked entry amount.")}: {money(entrySubtotal)}</p>
                  <LineItemsEditor items={items} onChange={setItems} money={money}/>
                  {!itemsMatch && <p role="alert" className="text-sm text-destructive">{t("Item total must match the linked cash book entry.")}</p>}
                </div>
                <label className="flex min-h-11 gap-3 items-center cursor-pointer border-t border-border pt-4"><input data-testid="checkbox-tax" type="checkbox" checked={taxEnabled} onChange={event => setTaxEnabled(event.target.checked)} className="accent-primary w-5 h-5"/><span className="text-sm font-medium">{t("Add GST / tax")}</span></label>
                {taxEnabled && <div><label htmlFor="tax-rate" className="block text-xs font-sans uppercase tracking-wider mb-2">{t("Rate (%)")}</label><Input id="tax-rate" data-testid="input-tax-rate" type="number" min="0" max="100" step="0.01" value={taxRate} onChange={event => setTaxRate(event.target.value)} required className="numeric min-h-11 text-base"/></div>}
                <label className="flex min-h-11 gap-3 items-center cursor-pointer border-t border-border pt-4"><input type="checkbox" checked={includeQr} onChange={event => setIncludeQr(event.target.checked)} className="accent-primary size-5"/><span className="text-sm font-medium">{t("Add payment QR to this invoice?")}</span></label>
                {includeQr && <label className="grid gap-1 text-xs font-medium">{t("Choose saved payment method")}
                  <select required className="min-h-11 rounded-md border border-border bg-background px-3 text-base" value={qrOptionId} onChange={event => setQrOptionId(Number(event.target.value))}>
                    <option value={0}>{t("Choose a payment destination")}</option>
                    {qrOptions.data?.map(option => <option key={option.id} value={option.id}>{option.label} · {paymentQrKindLabel(option.kind)}</option>)}
                  </select>
                  {!qrOptions.data?.length && <span className="text-xs text-muted-foreground">{t("Save a UPI ID, QR image or payment link in Settings first.")} <button type="button" className="underline" onClick={() => navigate("/settings")}>{t("Open Settings")}</button></span>}
                </label>}
                <p className="text-xs text-muted-foreground">{t("The invoice number is assigned when you issue it. It is not reserved in advance.")}</p>
                <Button data-testid="button-issue-invoice" type="submit" disabled={create.isPending || !!existing || !itemsMatch || !lineItemInputs || (includeQr && (!selectedQr || !qrOptionId))} className="w-full min-h-12">{create.isPending ? t("Issuing…") : t("Issue invoice")}</Button>
              </form>}
            </>}
          </div> : <div className="bg-card border border-dashed border-border p-7"><FileText size={25} className="text-profit mb-5"/><h2 className="text-xl font-semibold">{t("Ready when an entry is.")}</h2><p className="mt-2 text-sm text-muted-foreground leading-relaxed">{t("Open a cash book entry and choose Generate Bill to prefill its date, amount and payment method.")}</p><Button variant="outline" className="mt-6 min-h-11" onClick={() => navigate("/cashbook")}>{t("Go to cash book")}</Button></div>}
          <div><div className="flex items-center justify-between border-b border-border pb-3"><h2 className="text-lg font-semibold">{t("Issued invoices")}</h2><span className="font-sans text-xs text-muted-foreground"><span className="numeric">{invoices.data?.length ?? 0}</span> {t("saved")}</span></div>
            {invoices.data?.length ? <div className="max-h-[520px] overflow-auto divide-y divide-border">{invoices.data.map(invoice => <button key={invoice.id} data-testid={`button-view-invoice-${invoice.id}`} onClick={() => { handledInvoice.current = invoice.id; setSelectedInvoice(invoice); setIssued(null); setError(""); navigate(`/invoices?storeId=${invoice.storeId}&invoiceId=${invoice.id}`, { replace: true }); }} className={`text-left min-h-16 w-full p-4 hover:bg-secondary/60 transition-colors flex justify-between gap-4 ${activeInvoice?.id === invoice.id ? "bg-secondary" : ""}`}><span><strong className="numeric text-sm">{invoice.invoiceNumber}</strong><span className="block text-sm mt-1">{invoice.customerName}</span><span className="block font-sans text-xs text-muted-foreground mt-1"><span className="numeric">{fmtDate(invoice.entryDate)}</span> · {invoice.storeName}</span></span><strong className="numeric text-sm shrink-0">{money(invoice.totalAmount ?? invoice.amount * (1 + (invoice.taxRate ?? 0) / 100))}</strong></button>)}</div> : <p className="p-6 border border-dashed border-border mt-4 text-sm text-muted-foreground">{t("No saved invoices for this store yet.")}</p>}
          </div>
        </section>
        <section className="lg:sticky lg:top-6">
          <div className="print:hidden flex flex-wrap items-center justify-between gap-3 mb-3"><span className="font-sans text-xs text-muted-foreground uppercase tracking-widest">02 / {activeInvoice ? t("Issued document") : t("Live preview")}</span>{activeInvoice && <div className="flex gap-2"><Button data-testid="button-download-invoice" variant="outline" className="min-h-11 gap-2" disabled={exporting || !qrReady} onClick={() => void download(activeInvoice)}><Download size={14}/>{exporting ? t("Preparing…") : t("PDF")}</Button><Button data-testid="button-print-invoice" variant="outline" className="min-h-11 gap-2" onClick={() => window.print()}><Printer size={14}/> {t("Print")}</Button></div>}</div>
          <div ref={invoiceRef} id="invoice-print" className="bg-white text-[#17273a] border border-[#d7dce0] shadow-sm min-h-[600px] p-6 sm:p-10 print:border-0 print:shadow-none print:p-0 print:min-h-0">
            <div data-pdf-repeat-header="true">
              <div className="h-2 bg-[#17304c] -mx-6 -mt-6 sm:-mx-10 sm:-mt-10 mb-9 print:mx-0 print:mt-0"/>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-2">
                  <img src="/brand-mark.svg" alt="" className="size-11 object-contain"/>
                  <span className="font-serif text-lg font-semibold text-[#17304c]">{t("Cash Chatter")}</span>
                </div>
                <div className="flex min-w-0 items-start gap-3">
                  {logoPath && <img src={logoUrl(logoPath)} alt={t("{name} logo", { name: activeInvoice?.storeName || store?.name || t("Store") })} className="size-14 shrink-0 object-contain"/>}
                  <div><h2 className="text-xl font-bold">{activeInvoice?.storeName || store?.name || t("Your store")}</h2><p className="mt-1 text-xs text-[#66717d]">{activeInvoice ? activeInvoice.storeAddress : store?.address}</p><p className="text-xs text-[#66717d]">{activeInvoice ? activeInvoice.storeContact : store?.contact}</p></div>
                </div>
              </div>
              <div className="mt-6 flex items-end justify-between gap-4 border-b-2 border-[#17304c] pb-4">
                <h2 className="text-3xl font-bold tracking-tight">{t("INVOICE")}</h2>
                <div className="text-right">
                  <span data-testid="text-invoice-number" className={`${activeInvoice?.invoiceNumber ? "numeric" : "font-sans"} text-sm font-semibold`}>{activeInvoice?.invoiceNumber || t("Assigned on issue")}</span>
                  <p className="mt-1 font-mono text-xs text-[#66717d]">{(activeInvoice?.entryDate || entry?.date) ? fmtDate((activeInvoice?.entryDate || entry?.date)!) : "—"}</p>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4 py-8 text-sm"><div><p className="text-[10px] uppercase tracking-widest text-[#66717d] mb-2">{t("Bill to")}</p><p className="font-semibold">{activeInvoice?.customerName || customerName || t("Customer name")}</p><p>{activeInvoice?.customerPhone || customerPhone}</p></div><div><p className="text-[10px] uppercase tracking-widest text-[#66717d] mb-2">{t("Payment method")}</p><p>{(activeInvoice?.paymentMethod || entry?.paymentMethod) ? t((activeInvoice?.paymentMethod || entry?.paymentMethod)!) : "—"}</p>{(activeInvoice ? activeInvoice.voucherNumber : entry?.voucherNumber) && <div className="mt-4"><p className="text-[10px] uppercase tracking-widest text-[#66717d] mb-1">{t("Voucher number")}</p><p data-testid="text-invoice-voucher" className="font-mono font-semibold">{activeInvoice ? activeInvoice.voucherNumber : entry?.voucherNumber}</p></div>}</div></div>
            <DocumentLineItemsTable items={printableItems} money={money}/>
            <div className="ml-auto max-w-64 space-y-3 pt-6 text-sm">
              <div className="flex justify-between gap-4"><span>{t("Subtotal")}</span><span className="font-mono">{money(previewSubtotal)}</span></div>
              {(activeInvoice ? activeInvoice.taxRate != null : taxEnabled) && <div className="flex justify-between gap-4"><span>{t("GST ({rate}%)", { rate: previewTaxRate })}</span><span className="font-mono">{money(previewTax)}</span></div>}
              <div className="flex justify-between gap-4 border-t border-[#17304c] pt-3 text-lg font-bold"><span>{t("Total")}</span><span className="font-mono">{money(previewTotal)}</span></div>
              {amountPaid != null && <div className="flex justify-between gap-4"><span>{t("Amount paid")}</span><span className="font-mono">{money(amountPaid)}</span></div>}
              {amountDue != null && <div className="flex justify-between gap-4 border-t border-[#d7dce0] pt-3 font-semibold"><span>{t("Amount due")}</span><span className="font-mono">{money(amountDue)}</span></div>}
            </div>
            {qr && <div className="mt-8 border-t border-[#d7dce0] pt-5 text-center">
              <p className="mb-3 text-sm font-semibold">{qr.label || t("Payment QR")}</p>
              {qr.kind === "image" ? <img src={objectUrl(qr.value)} alt={t("Payment QR")} className="mx-auto size-44 object-contain"/> : qrDataUrl ? <img src={qrDataUrl} alt={t("Payment QR")} className="mx-auto size-44 object-contain"/> : <p className="text-sm">{t("Preparing payment QR…")}</p>}
              {qr.kind === "link" && <a href={qr.value} target="_blank" rel="noreferrer" className="mt-2 block break-all text-xs underline">{qr.value}</a>}
            </div>}
            <p data-pdf-capture-hide="true" className="mt-12 border-t border-[#d7dce0] pt-4 text-[10px] text-[#66717d]">{t("Issued from a recorded cash book entry · Cash Chatter")} · Generated by Cash Chatter</p>
          </div>
        </section>
      </div>
    </div>
    <style>{`@media print { @page { margin: 16mm; } body, html, #root { background: white !important; color: #17273a !important; } body * { visibility: hidden !important; } #invoice-print, #invoice-print * { visibility: visible !important; } #invoice-print { position: absolute; left: 0; top: 0; width: 100%; background: white !important; color: #17273a !important; } }`}</style>
  </main>;
}
