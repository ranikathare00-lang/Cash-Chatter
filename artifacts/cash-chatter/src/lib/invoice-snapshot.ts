import type { Invoice } from "@workspace/api-client-react";
import type { InvoiceSnapshot } from "@/lib/pdf-exports";

export const invoiceLogoUrl = (path?: string | null) => (path?.startsWith("/objects/") ? `/api/storage${path}` : path || undefined);

/**
 * Single source for a SAVED invoice's preview/PDF. Uses only fields stored on the invoice:
 * no live store or entry lookups, so later edits never alter an issued document.
 * Invest/profit are not part of the saved invoice and are intentionally omitted.
 */
export function buildSavedInvoiceSnapshot(invoice: Invoice): InvoiceSnapshot {
  const rate = invoice.taxRate ?? 0;
  return {
    store: {
      storeName: invoice.storeName,
      address: invoice.storeAddress || "",
      contact: invoice.storeContact || "",
      logoUrl: invoiceLogoUrl(invoice.storeLogoPath),
    },
    invoiceNumber: invoice.invoiceNumber,
    voucherNumber: invoice.voucherNumber ?? null,
    entryDate: invoice.entryDate,
    description: invoice.entryDescription,
    amount: invoice.amount,
    paymentMethod: invoice.paymentMethod,
    customerName: invoice.customerName,
    customerPhone: invoice.customerPhone || undefined,
    tax: { enabled: invoice.taxRate != null, rate, amount: invoice.taxAmount ?? (invoice.amount * rate) / 100 },
  };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Parse a COMPLETE date typed by a user (ISO, d/m/yyyy, d-m-yyyy, "12 May 2024", "12 September 2024") to ISO, else null. */
export function parseFullDateQuery(query: string): string | null {
  const q = query.trim().toLowerCase().replace(/,/g, "");
  let d: number, m: number, y: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q);
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(q))) { d = +r[1]; m = +r[2]; y = +r[3]; }
  else if ((r = /^(\d{1,2})\s+([a-z]{3,9})\s+(\d{4})$/.exec(q))) {
    const idx = MONTHS.findIndex(name => name === r![2] || (r![2].length === 3 && name.startsWith(r![2])));
    if (idx < 0) return null;
    d = +r[1]; m = idx + 1; y = +r[3];
  } else if ((r = /^([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{4})$/.exec(q))) {
    const idx = MONTHS.findIndex(name => name === r![1] || (r![1].length === 3 && name.startsWith(r![1])));
    if (idx < 0) return null;
    m = idx + 1; d = +r[2]; y = +r[3];
  } else return null;
  const check = new Date(Date.UTC(2000, m - 1, d)); check.setUTCFullYear(y);
  if (m < 1 || m > 12 || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
}

/** Partial-date text (month name, "May 2024", "12 May") for substring search. Never contains a full date. */
export function invoiceDatePartials(iso: string): string[] {
  const r = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!r) return [iso];
  const mi = Number(r[2]) - 1, day = Number(r[3]);
  const long = MONTHS[mi] ?? "", short = long.slice(0, 3);
  return [long, short, `${long} ${r[1]}`, `${short} ${r[1]}`, `${day} ${long}`, `${day} ${short}`, r[1]];
}

/** Only a whole valid number/currency query is treated as an amount; arbitrary text never is. */
export function amountQuery(v: string): string {
  const m = /^(?:₹|rs\.?)?\s*(\d{1,3}(?:,\d{2,3})+|\d+)(\.\d+)?$/i.exec(v.trim());
  return m ? m[1].replace(/,/g, "") + (m[2] ?? "") : "";
}

const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const invoiceTotal = (i: Invoice) => i.totalAmount ?? i.amount * (1 + (i.taxRate ?? 0) / 100);

export function invoiceMatches(i: Invoice, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return false;
  const fullDate = parseFullDateQuery(q);
  if (fullDate) return i.entryDate.slice(0, 10) === fullDate;
  const text = [i.invoiceNumber, i.customerName, i.storeName, i.entryDescription, i.voucherNumber, i.entryDate, ...invoiceDatePartials(i.entryDate), money(i.amount), money(invoiceTotal(i))]
    .filter(Boolean).join(" ").toLowerCase();
  if (text.includes(q)) return true;
  const amt = amountQuery(q);
  if (!amt) return false;
  return [i.amount, invoiceTotal(i)].some(n => n.toFixed(2) === Number(amt).toFixed(2) || String(n) === amt);
}
