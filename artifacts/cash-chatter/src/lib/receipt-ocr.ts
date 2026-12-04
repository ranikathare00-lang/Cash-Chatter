import { msg } from "@/i18n";
import { readReceiptDirection } from "./receipt-entry-mapping";
export type ReceiptFields = {
  amount?: number;
  date?: string;
  description?: string;
  partyName?: string;
  items?: ReceiptLineItem[];
  paymentMethod?: "Cash" | "UPI" | "Bank";
  taxPaid?: number;
  categoryName?: string;
  direction?: "income" | "expense";
};

export type ReceiptLineItem = {
  description: string;
  quantity: number;
  unitPrice: number;
  gstRate?: number;
  lineTotal?: number;
};

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MAX_RECEIPT_AMOUNT = 999_999_999_999;

function receiptLines(text: string): string[] {
  return text.split(/\r?\n/).map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function validDate(year: number, month: number, day: number): string | undefined {
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return undefined;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return undefined;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function monthNumber(monthName: string): number {
  return ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
    .findIndex(value => monthName.toLowerCase().startsWith(value)) + 1;
}

function fullYear(value: string): number {
  const year = Number(value);
  return year < 100 ? 2000 + year : year;
}

function readReceiptDate(text: string): string | undefined {
  const iso = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(text);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/.exec(text);
  if (numeric) {
    return validDate(fullYear(numeric[3]), Number(numeric[2]), Number(numeric[1]));
  }

  const namedDayFirst = new RegExp(`\\b(\\d{1,2})\\s+(${MONTH})\\.?[,]?\\s+(\\d{2,4})\\b`, "i").exec(text);
  if (namedDayFirst) {
    return validDate(fullYear(namedDayFirst[3]), monthNumber(namedDayFirst[2]), Number(namedDayFirst[1]));
  }
  const namedMonthFirst = new RegExp(`\\b(${MONTH})\\.?\\s+(\\d{1,2}),?\\s+(\\d{2,4})\\b`, "i").exec(text);
  if (namedMonthFirst) {
    return validDate(fullYear(namedMonthFirst[3]), monthNumber(namedMonthFirst[1]), Number(namedMonthFirst[2]));
  }

  return undefined;
}

function lastMoneyValue(text: string): number | undefined {
  const matches = [...text.matchAll(/(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)/gi)];
  for (const match of matches.reverse()) {
    const end = (match.index ?? 0) + match[0].length;
    if (/^\s*%/.test(text.slice(end))) continue;
    const value = Number(match[1].replaceAll(",", ""));
    if (Number.isFinite(value) && value >= 0 && value <= MAX_RECEIPT_AMOUNT) return value;
  }
  return undefined;
}

function readTotal(lines: string[]): number | undefined {
  const labels = [
    /\bgrand\s*total\b/i,
    /\bamount\s+paid\b/i,
    /\binvoice\s+total\b/i,
    /\bbill\s+total\b/i,
    /\bnet\s+amount\b/i,
    /\btotal\s+amount\b/i,
    /\bamount\s+received\b/i,
    /\bcash\s+received\b/i,
    /\bpayment\s+received\b/i,
    /\btotal\b/i,
  ];
  for (const label of labels) {
    for (const line of lines) {
      if (/\b(?:sub\s*total|tax\s+total|total\s+(?:qty|quantity))\b/i.test(line)) continue;
      const match = label.exec(line);
      if (!match) continue;
      const amount = lastMoneyValue(line.slice(match.index + match[0].length));
      if (amount !== undefined) return amount;
    }
  }
  return undefined;
}

function readDescription(lines: string[]): string | undefined {
  return lines.slice(0, 10).find(line =>
    line.length >= 2 &&
    line.length <= 100 &&
    /[a-z]/i.test(line) &&
    !/^(?:tax\s+invoice|sales?\s+(?:invoice|receipt|bill)|invoice|receipt|bill|date|time|gstin|gst\s*no|phone|mobile|customer|original|duplicate|payment|amount|total|sub\s*total|cgst|sgst|igst|gst|description|particulars|qty|quantity|rate|hsn|sac|address)\b/i.test(line) &&
    !/\b(?:\d{10,}|[A-Z0-9]{15})\b/i.test(line) &&
    !/^[\d\s./:+-]+$/.test(line)
  );
}

function readPartyName(lines: string[], direction?: ReceiptFields["direction"]): string | undefined {
  if (direction !== "income") return readDescription(lines);
  const labeled = lines.find(line => /^(?:customer|bill\s+to|sold\s+to)\s*[:\-]/i.test(line));
  const match = labeled?.match(/^(?:customer|bill\s+to|sold\s+to)\s*[:\-]\s*(.{2,100})$/i);
  return match?.[1]?.trim();
}

function readLineItems(lines: string[]): ReceiptLineItem[] {
  const money = String.raw`(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)`;
  const row = new RegExp(
    String.raw`^(.{2,100}?)\s+(\d{1,6}(?:\.\d{1,3})?)\s+${money}(?:\s+(\d{1,3}(?:\.\d{1,2})?)\s*%)?(?:\s+${money})?$`,
    "i",
  );
  const excluded = /\b(?:subtotal|sub\s*total|grand\s*total|invoice\s*total|bill\s*total|tax\s*total|discount|round\s*off|amount\s*paid|cash\s*received|change\s*due|balance\s*due|cgst|sgst|igst|gstin|hsn|sac|qty|quantity|rate|total)\b/i;
  const results: ReceiptLineItem[] = [];

  for (const line of lines) {
    if (results.length >= 100 || excluded.test(line)) continue;
    const match = row.exec(line);
    if (!match) continue;
    const description = match[1].trim().replace(/^[\d./-]+\s+/, "");
    if (!/[a-z]/i.test(description) || description.length > 100) continue;
    const quantity = Number(match[2]);
    const unitPrice = Number(match[3].replaceAll(",", ""));
    const gstRate = match[4] === undefined ? undefined : Number(match[4]);
    const lineTotal = match[5] === undefined ? undefined : Number(match[5].replaceAll(",", ""));
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 ||
      !Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > MAX_RECEIPT_AMOUNT ||
      (gstRate !== undefined && (gstRate < 0 || gstRate > 100)) ||
      (lineTotal !== undefined && (!Number.isFinite(lineTotal) || lineTotal < 0 || lineTotal > MAX_RECEIPT_AMOUNT))) {
      continue;
    }
    results.push({
      description,
      quantity,
      unitPrice,
      ...(gstRate === undefined ? {} : { gstRate }),
      ...(lineTotal === undefined ? {} : { lineTotal }),
    });
  }
  return results;
}

function readPaymentMethod(lines: string[]): ReceiptFields["paymentMethod"] {
  const paymentLines = lines.filter(line =>
    /\b(?:payment\s*(?:mode|method)|paid\s+by|tender(?:ed)?|transaction\s+type|received\s+in)\b/i.test(line)
  );
  const evidence = [...paymentLines, ...lines.filter(line =>
    /\b(?:upi\s*(?:ref|id|txn|transaction)|phonepe|google\s*pay|gpay|paytm|bhim|neft|imps|rtgs|debit\s*card|credit\s*card|card\s*(?:ending|payment))\b/i.test(line)
  )].join(" ");
  if (/\b(?:upi|phonepe|google\s*pay|gpay|paytm|bhim|vpa)\b/i.test(evidence)) return "UPI";
  if (/\b(?:neft|imps|rtgs|bank\s*transfer|debit\s*card|credit\s*card|card\s*(?:ending|payment))\b/i.test(evidence)) {
    return "Bank";
  }
  if (/\b(?:cash|cash\s*tendered)\b/i.test(evidence)) return "Cash";
  return undefined;
}

function readGstPaid(lines: string[], total?: number): number | undefined {
  const components = lines
    .filter(line => /\b(?:cgst|sgst|igst)\b/i.test(line))
    .map(lastMoneyValue)
    .filter((amount): amount is number => amount !== undefined && amount > 0);
  let amount = components.length
    ? Math.round(components.reduce((sum, component) => sum + component, 0) * 100) / 100
    : undefined;

  if (amount === undefined) {
    for (const line of lines) {
      if (/\bgstin\b/i.test(line) || !/\bgst(?:\s+(?:amount|total|paid))?\b/i.test(line)) continue;
      amount = lastMoneyValue(line);
      if (amount !== undefined && amount > 0) break;
    }
  }
  return amount !== undefined && (total === undefined || amount <= total) ? amount : undefined;
}

function readCategoryName(lines: string[]): string | undefined {
  const line = lines.find(value => /^(?:expense\s+)?category\s*[:\-]/i.test(value));
  const match = line?.match(/^(?:expense\s+)?category\s*[:\-]\s*(.{2,60})$/i);
  return match?.[1]?.trim();
}

export function parseReceiptText(text: string): ReceiptFields {
  const lines = receiptLines(text);
  const amount = readTotal(lines);
  const date = readReceiptDate(text);
  const description = readDescription(lines);
  const paymentMethod = readPaymentMethod(lines);
  const categoryName = readCategoryName(lines);
  const direction = readReceiptDirection(text);
  const partyName = readPartyName(lines, direction);
  const items = readLineItems(lines);
  const taxPaid = direction === "income" ? undefined : readGstPaid(lines, amount);

  return {
    ...(Number.isFinite(amount) && amount! >= 0 ? { amount } : {}),
    ...(date ? { date } : {}),
    ...(description ? { description } : {}),
    ...(partyName ? { partyName } : {}),
    ...(items.length ? { items } : {}),
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(taxPaid !== undefined ? { taxPaid } : {}),
    ...(categoryName ? { categoryName } : {}),
    ...(direction ? { direction } : {}),
  };
}

export async function recognizeReceipt(
  file: File,
  onProgress?: (progress: number) => void,
): Promise<ReceiptFields> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    logger: event => {
      if (event.status === "recognizing text") onProgress?.(event.progress);
    },
  });
  try {
    const result = await worker.recognize(file);
    const fields = parseReceiptText(result.data.text);
    if (!Object.keys(fields).length) throw new Error(msg("No clear amount, date, or supplier could be read."));
    return fields;
  } finally {
    await worker.terminate();
  }
}
