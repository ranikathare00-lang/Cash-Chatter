import { exportElementPagesPdf } from "./html-pdf";
import { formatBusinessReportPeriod } from "./business-report-format";

export { formatBusinessReportPeriod } from "./business-report-format";

type Row = Record<string, unknown>;

export interface BusinessReportPdfInput {
  shopName: string;
  reportName: string;
  periodLabel: string;
  generatedAt: string;
  currency: "INR" | "USD";
  summary: {
    income: number;
    expense: number;
    profit: number;
    openingBalance: number;
    closingBalance: number;
    balanceSide?: string;
    moneyIn: number;
    moneyOut: number;
    cashBalance: number;
    bankBalance: number;
    receivable: number;
    payable: number;
    outputGst: number;
    inputGst: number;
    estimatedGstPayable: number;
    hasGst: boolean;
  };
  entries: Row[];
  transactions: Row[];
  categories: Row[];
}

const WIDTH = 718;
const HEIGHT = 1000;
const INK = "#17273a";
const NAVY = "#17304c";
const MUTED = "#66717d";
const RULE = "#d7dce0";
const PALETTE = ["#61A9BD", "#E98E2E", "#44986D", "#1F74AD", "#DD83C9", "#9267C6", "#8D6C5B", "#D8524F"];

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  return result;
}

function css<T extends HTMLElement>(element: T, styles: Partial<CSSStyleDeclaration>): T {
  Object.assign(element.style, styles);
  return element;
}

function value(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function formatMoney(input: number, currency: "INR" | "USD"): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(input) ? input : 0);
}

function formatDate(input: unknown): string {
  const raw = String(input ?? "");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : new Date(raw);
  if (!Number.isFinite(date.getTime())) return raw;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function balanceSide(amount: number, forced?: "DR" | "CR"): "DR" | "CR" {
  return forced ?? (amount < 0 ? "CR" : "DR");
}

function formatBalance(amount: number, currency: "INR" | "USD", forced?: "DR" | "CR"): string {
  return `${formatMoney(Math.abs(amount), currency)} ${balanceSide(amount, forced)}`;
}

function receiptAttached(entry: Row): string {
  return entry.imageUrl || entry.receiptUrl || entry.receiptImageUrl ? "Yes" : "No";
}

function entryType(entry: Row): string {
  return String(entry.type ?? "").toLowerCase() === "income" ? "Income (Sales)" : "Cost (Expense)";
}

function basePage(data: BusinessReportPdfInput, sectionTitle: string): HTMLDivElement {
  const root = css(node("div"), {
    boxSizing: "border-box",
    width: `${WIDTH}px`,
    height: `${HEIGHT}px`,
    overflow: "hidden",
    padding: "34px 36px 38px",
    background: "#fff",
    color: INK,
    fontFamily: '"DM Sans", "Noto Sans Devanagari", "Noto Sans Kannada", "Noto Sans Tamil", "Noto Sans Telugu", system-ui, sans-serif',
    lineHeight: "1.45",
    display: "flex",
    flexDirection: "column",
  });
  const header = css(node("div"), {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    borderBottom: `2px solid ${NAVY}`,
    paddingBottom: "14px",
    flex: "0 0 auto",
  });
  const brand = css(node("div"), { display: "flex", alignItems: "center", gap: "10px", minWidth: "0" });
  const mark = node("img");
  mark.src = "/brand-mark.svg";
  mark.alt = "";
  css(mark, { width: "40px", height: "40px", objectFit: "contain" });
  brand.append(mark, css(node("strong", "Cash Chatter"), { color: NAVY, fontSize: "15px", whiteSpace: "nowrap" }));
  const shop = css(node("strong", data.shopName), {
    color: NAVY,
    fontSize: "17px",
    textAlign: "right",
    overflowWrap: "anywhere",
    maxWidth: "55%",
  });
  header.append(brand, shop);
  root.append(header);

  const metadata = css(node("div"), {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "4px 20px",
    padding: "14px 0 12px",
    borderBottom: `1px solid ${RULE}`,
    flex: "0 0 auto",
  });
  metadata.append(
    css(node("strong", sectionTitle), { fontSize: "20px", color: NAVY, gridColumn: "1 / -1" }),
    css(node("span", `Period: ${data.periodLabel}`), { color: MUTED, fontSize: "11px" }),
    css(node("span", `Generated: ${formatDate(data.generatedAt)}`), { color: MUTED, fontSize: "11px", textAlign: "right" }),
  );
  root.append(metadata);
  return root;
}

function sectionTitle(text: string): HTMLElement {
  return css(node("h2", text), {
    margin: "16px 0 8px",
    paddingBottom: "5px",
    borderBottom: `1px solid ${RULE}`,
    color: NAVY,
    fontSize: "13px",
    lineHeight: "1.4",
  });
}

function summaryMetric(label: string, text: string): HTMLElement {
  const cell = css(node("div"), {
    borderBottom: `1px solid ${RULE}`,
    padding: "7px 4px",
    minWidth: "0",
  });
  cell.append(
    css(node("p", label), { margin: "0", color: MUTED, fontSize: "10px" }),
    css(node("p", text), { margin: "3px 0 0", color: INK, fontWeight: "700", fontSize: "13px", overflowWrap: "anywhere" }),
  );
  return cell;
}

function moneyFlowBars(inflow: number, outflow: number, currency: "INR" | "USD"): HTMLElement {
  const wrapper = css(node("div"), { display: "grid", gap: "12px", padding: "4px 0 10px" });
  const max = Math.max(Math.abs(inflow), Math.abs(outflow), 1);
  const items = [
    { name: "Money in", amount: inflow, color: PALETTE[0] },
    { name: "Money out", amount: outflow, color: PALETTE[1] },
  ];
  for (const item of items) {
    const line = css(node("div"), { display: "grid", gridTemplateColumns: "82px 1fr 104px", gap: "10px", alignItems: "center" });
    line.append(css(node("span", item.name), { color: MUTED, fontSize: "10px", fontWeight: "600" }));
    const track = css(node("div"), { height: "15px", background: "#f0f3f5", borderRadius: "3px", overflow: "hidden" });
    track.append(css(node("div"), {
      height: "100%",
      width: `${Math.max(item.amount ? 3 : 0, (Math.abs(item.amount) / max) * 100)}%`,
      background: item.color,
    }));
    line.append(track, css(node("strong", formatMoney(item.amount, currency)), { textAlign: "right", fontSize: "10px", whiteSpace: "nowrap" }));
    wrapper.append(line);
  }
  return wrapper;
}

function categoryBars(categories: Row[], currency: "INR" | "USD"): HTMLElement {
  const wrapper = css(node("div"), { display: "grid", gap: "7px", padding: "2px 0 8px" });
  const sorted = [...categories]
    .map(row => ({ name: String(row.category ?? "Uncategorized") || "Uncategorized", amount: value(row.expense) }))
    .filter(row => row.amount !== 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8);
  if (!sorted.length) {
    wrapper.append(css(node("p", "No expense categories in this period."), { margin: "4px 0", color: MUTED, fontSize: "10px" }));
    return wrapper;
  }
  if (categories.length > sorted.length) {
    wrapper.append(css(node("p", `Top ${sorted.length} of ${categories.length} categories by Cost (Expense).`), {
      margin: "0 0 3px",
      color: MUTED,
      fontSize: "9px",
    }));
  }
  const max = Math.max(...sorted.map(row => Math.abs(row.amount)), 1);
  sorted.forEach((item, index) => {
    const line = css(node("div"), {
      display: "grid",
      gridTemplateColumns: "130px 1fr 100px",
      gap: "9px",
      alignItems: "center",
      minWidth: "0",
    });
    line.append(css(node("span", item.name), { fontSize: "10px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }));
    const track = css(node("div"), { height: "12px", background: "#f0f3f5", borderRadius: "3px", overflow: "hidden" });
    track.append(css(node("div"), {
      height: "100%",
      width: `${Math.max(2, (Math.abs(item.amount) / max) * 100)}%`,
      background: PALETTE[index % PALETTE.length],
    }));
    line.append(track, css(node("strong", formatMoney(item.amount, currency)), { textAlign: "right", fontSize: "10px", whiteSpace: "nowrap" }));
    wrapper.append(line);
  });
  return wrapper;
}

function summaryPage(data: BusinessReportPdfInput): HTMLDivElement {
  const root = basePage(data, data.reportName);
  const summary = data.summary;
  const profit = value(summary.income) - value(summary.expense);
  const grid = css(node("div"), {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "4px 16px",
  });
  [
    ["Income (Sales)", formatMoney(summary.income, data.currency)],
    ["Cost (Expense)", formatMoney(summary.expense, data.currency)],
    ["Profit", formatMoney(profit, data.currency)],
    ["Opening balance", formatBalance(summary.openingBalance, data.currency)],
    ["Money in", formatMoney(summary.moneyIn, data.currency)],
    ["Money out", formatMoney(summary.moneyOut, data.currency)],
    ["Closing balance", formatBalance(summary.closingBalance, data.currency, summary.balanceSide === "CR" ? "CR" : undefined)],
    ["Cash balance", formatBalance(summary.cashBalance, data.currency, "DR")],
    ["Bank / UPI balance", formatBalance(summary.bankBalance, data.currency, "DR")],
    ["Customer receivable", formatBalance(summary.receivable, data.currency, "DR")],
    ["Supplier payable", formatBalance(summary.payable, data.currency, "CR")],
  ].forEach(([label, text]) => grid.append(summaryMetric(label, text)));
  root.append(sectionTitle("Summary"), grid);

  if (data.reportName === "Monthly report") {
    root.append(sectionTitle("Money in vs Money out"), moneyFlowBars(summary.moneyIn, summary.moneyOut, data.currency));
    root.append(sectionTitle("Cost by category"), categoryBars(data.categories, data.currency));
  }

  if (summary.hasGst) {
    const gst = css(node("div"), {
      marginTop: "8px",
      border: `1px solid ${RULE}`,
      borderLeft: `4px solid ${PALETTE[0]}`,
      padding: "10px 12px",
      display: "grid",
      gridTemplateColumns: "1fr 1fr 1fr",
      gap: "12px",
      alignItems: "center",
    });
    gst.append(
      css(node("strong", "Estimated GST payable (check with your CA)"), { fontSize: "10px", color: NAVY }),
      css(node("span", `Output GST: ${formatMoney(summary.outputGst, data.currency)}`), { fontSize: "10px" }),
      css(node("span", `Input GST: ${formatMoney(summary.inputGst, data.currency)}`), { fontSize: "10px" }),
    );
    root.append(gst);
  }
  return root;
}

const ENTRY_COLUMNS = [
  { key: "date", title: "Date", width: "58px" },
  { key: "description", title: "Description", width: "1.35fr" },
  { key: "party", title: "Party", width: "0.9fr" },
  { key: "category", title: "Category", width: "0.8fr" },
  { key: "type", title: "Type", width: "0.82fr" },
  { key: "paymentMethod", title: "Payment method", width: "0.82fr" },
  { key: "totalAmount", title: "Total", width: "70px" },
  { key: "amountPaid", title: "Paid", width: "64px" },
  { key: "amountDue", title: "Due", width: "64px" },
  { key: "receiptAttached", title: "Receipt", width: "46px" },
];

function entryTablePage(data: BusinessReportPdfInput, entries: Row[], pageNumber: number): HTMLDivElement {
  const root = basePage(data, `${data.reportName} · Entries ${pageNumber}`);
  root.append(sectionTitle("Entries"));
  const table = css(node("div"), {
    display: "grid",
    gridTemplateColumns: ENTRY_COLUMNS.map(column => column.width).join(" "),
    width: "100%",
    fontSize: "8px",
    lineHeight: "1.35",
  });
  for (const column of ENTRY_COLUMNS) {
    table.append(css(node("strong", column.title), {
      padding: "7px 3px",
      color: "#fff",
      background: NAVY,
      overflowWrap: "anywhere",
      borderRight: "1px solid #ffffff55",
    }));
  }
  entries.forEach((entry, rowIndex) => {
    const values: Record<string, string> = {
      date: formatDate(entry.date),
      description: String(entry.description ?? "—"),
      party: String(entry.party ?? "—"),
      category: String(entry.category ?? "Uncategorized"),
      type: entryType(entry),
      paymentMethod: String(entry.paymentMethod ?? "—"),
      totalAmount: formatMoney(value(entry.totalAmount ?? entry.amount), data.currency),
      amountPaid: formatMoney(value(entry.amountPaid), data.currency),
      amountDue: formatMoney(value(entry.amountDue), data.currency),
      receiptAttached: receiptAttached(entry),
    };
    for (const column of ENTRY_COLUMNS) {
      table.append(css(node("span", values[column.key]), {
        minWidth: "0",
        padding: "6px 3px",
        borderBottom: `1px solid ${RULE}`,
        background: rowIndex % 2 === 1 ? "#f5f7f9" : "#fff",
        overflowWrap: "anywhere",
        textAlign: ["totalAmount", "amountPaid", "amountDue"].includes(column.key) ? "right" : "left",
      }));
    }
  });
  root.append(table);
  return root;
}

export async function exportBusinessReportPdf(data: BusinessReportPdfInput, filename: string): Promise<void> {
  const pages: HTMLDivElement[] = [summaryPage(data)];
  const categoryByEntryId = new Map<number, string>();
  for (const transaction of data.transactions) {
    const id = Number(transaction.entryId);
    if (Number.isFinite(id) && !categoryByEntryId.has(id)) categoryByEntryId.set(id, String(transaction.category ?? "Uncategorized"));
  }
  const entries: Row[] = data.entries
    .map((entry): Row => ({ ...entry, category: entry.category ?? categoryByEntryId.get(Number(entry.id)) ?? "Uncategorized" }))
    .sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
  const pageSize = 9;
  for (let offset = 0; offset < entries.length; offset += pageSize) {
    pages.push(entryTablePage(data, entries.slice(offset, offset + pageSize), Math.floor(offset / pageSize) + 1));
  }
  if (pages.length === 1 && entries.length === 0) {
    const noRows = css(node("p", "No entries in this period."), { color: MUTED, fontSize: "11px" });
    pages[0].append(sectionTitle("Entries"), noRows);
  }
  await exportElementPagesPdf(pages, filename, 1.8);
}
