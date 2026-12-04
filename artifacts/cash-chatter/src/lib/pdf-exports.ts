import { buildReportCsv } from "./report-csv";
import { exportElementPagesPdf, exportElementPdf } from "./html-pdf";
import { getCurrentLanguage, msg, tr } from "@/i18n";
import { intlLocale } from "@/i18n/languages";
import { formatBalance } from "./document-output";

export { buildReportCsv } from "./report-csv";

export interface InvoiceStoreSnapshot {
  storeName: string;
  address: string;
  contact: string;
  logoUrl?: string;
}

export interface InvoiceTaxSnapshot {
  enabled: boolean;
  rate: number;
  amount: number;
}

export interface InvoiceSnapshot {
  store: InvoiceStoreSnapshot;
  invoiceNumber: string;
  voucherNumber?: string | null;
  entryDate: string;
  description: string;
  amount: number;
  invest?: number;
  profit?: number;
  paymentMethod: string;
  customerName?: string;
  customerPhone?: string;
  tax: InvoiceTaxSnapshot;
}

export interface ReportEntrySnapshot {
  date: string;
  description: string;
  amount: number;
  invest: number;
  revenue: number;
  profit: number;
  category: string;
  paymentMethod: string;
}

export interface ReportSnapshot {
  period: "daily" | "weekly" | "monthly" | "financial-year";
  periodLabel: string;
  pdfPeriodLabel?: string;
  generatedAt?: string;
  storeName: string;
  storeAddress?: string;
  storeContact?: string;
  logoUrl?: string;
  openingBalance: number;
  closingBalance: number;
  entries: ReportEntrySnapshot[];
}

type ReportPdfSnapshot = Omit<ReportSnapshot, "period"> & {
  period: ReportSnapshot["period"] | "daily";
};

export interface LedgerSnapshot {
  storeName: string;
  storeAddress?: string;
  storeContact?: string;
  logoUrl?: string;
  periodLabel: string;
  generatedAt?: string;
  openingBalance: number;
  inflows: number;
  outflows: number;
  closingBalance: number;
  lines: Array<{
    date: string;
    particulars: string;
    voucherNumber: string;
    account: string;
    debit: number;
    credit: number;
    balance: number;
  }>;
}

const PDF_LABEL_KEYS = {
  summary: msg("Summary"),
  categoryBreakdown: msg("Category breakdown"),
  lineItems: msg("Line items"),
  noEntries: msg("No entries in this period."),
  unspecified: msg("Unspecified"),
  continued: msg("continued"),
  cashEntry: msg("Cash entry"),
} as const;

const FONT_STACK = '"DM Sans", "Noto Sans Devanagari", "Noto Sans Kannada", "Noto Sans Tamil", "Noto Sans Telugu", system-ui, sans-serif';
const PAGE_WIDTH = 718;
const PAGE_HEIGHT = 1000;
const INK = "#17273a";
const MUTED = "#66717d";
const NAVY = "#17304c";
const RULE = "#d7dce0";

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  css?: Partial<CSSStyleDeclaration>,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (css) Object.assign(node.style, css);
  return node;
}

function setStyles(node: HTMLElement, css: Partial<CSSStyleDeclaration>): HTMLElement {
  Object.assign(node.style, css);
  return node;
}

function filenamePart(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "export";
}

function formatMoney(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat(intlLocale(getCurrentLanguage()), {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeAmount);
}

function formatDate(value: string): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function makeCanvasRoot(): HTMLDivElement {
  return setStyles(element("div"), {
    boxSizing: "border-box",
    width: `${PAGE_WIDTH}px`,
    margin: "0",
    padding: "42px 46px",
    background: "#ffffff",
    color: INK,
    fontFamily: FONT_STACK,
    fontSize: "14px",
    lineHeight: "1.55",
    overflowWrap: "anywhere",
    wordBreak: "normal",
  }) as HTMLDivElement;
}

function addStoreHeader(
  root: HTMLElement,
  name: string,
  address: string,
  contact: string,
  logoUrl?: string,
): void {
  const header = setStyles(element("div"), {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    borderBottom: `2px solid ${NAVY}`,
    paddingBottom: "22px",
    marginBottom: "28px",
  });
  const brandMark = element("img");
  brandMark.src = "/brand-mark.svg";
  brandMark.alt = "";
  setStyles(brandMark, { width: "48px", height: "48px", objectFit: "contain", flex: "0 0 auto" });
  header.append(brandMark);
  header.append(setStyles(element("strong", label("Cash Chatter")), {
    color: NAVY,
    fontSize: "15px",
    lineHeight: "1.3",
    whiteSpace: "nowrap",
  }));
  header.append(setStyles(element("span"), {
    width: "1px",
    height: "42px",
    background: RULE,
    margin: "0 4px",
    flex: "0 0 auto",
  }));
  if (logoUrl) {
    const logo = element("img");
    logo.src = logoUrl;
    logo.alt = "";
    setStyles(logo, { width: "52px", height: "52px", objectFit: "contain", flex: "0 0 auto" });
    header.append(logo);
  }
  const details = setStyles(element("div"), { minWidth: "0", flex: "1" });
  details.append(
    setStyles(element("h1", name), {
      margin: "0",
      color: NAVY,
      fontSize: "21px",
      lineHeight: "1.45",
      fontWeight: "700",
    }),
  );
  if (address) details.append(element("p", address, { margin: "5px 0 0", color: MUTED }));
  if (contact) details.append(element("p", contact, { margin: "2px 0 0", color: MUTED }));
  header.append(details);
  root.append(header);
}

function addDocumentHeading(root: HTMLElement, title: string, subtitle?: string): void {
  root.append(
    setStyles(element("h2", title), {
      margin: "0 0 6px",
      color: NAVY,
      fontSize: "25px",
      lineHeight: "1.4",
      fontWeight: "700",
    }),
  );
  if (subtitle) root.append(element("p", subtitle, { margin: "0 0 22px", color: MUTED }));
}

function label(key: string, vars?: Record<string, string | number>): string {
  return tr(key, vars);
}

function appendLabelValue(
  parent: HTMLElement,
  title: string,
  value: string,
  width = "50%",
): void {
  const cell = setStyles(element("div"), { width, minWidth: "0", padding: "9px 0" });
  cell.append(
    element("p", title, { margin: "0", color: MUTED, fontSize: "12px", fontWeight: "600" }),
    element("p", value, { margin: "4px 0 0", color: INK, fontWeight: "600" }),
  );
  parent.append(cell);
}

function makeInvoiceElement(snapshot: InvoiceSnapshot): HTMLDivElement {
  const root = makeCanvasRoot();
  addStoreHeader(root, snapshot.store.storeName, snapshot.store.address, snapshot.store.contact, snapshot.store.logoUrl);
  const titleLine = setStyles(element("div"), {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "20px",
    borderBottom: `1px solid ${RULE}`,
    paddingBottom: "14px",
    marginBottom: "22px",
  });
  titleLine.append(
    element("h2", label("INVOICE"), { margin: "0", color: NAVY, fontSize: "24px", lineHeight: "1.45" }),
    element("strong", snapshot.invoiceNumber, { textAlign: "right", overflowWrap: "anywhere" }),
  );
  root.append(titleLine);

  const details = setStyles(element("div"), {
    display: "flex",
    flexWrap: "wrap",
    columnGap: "28px",
    borderBottom: `1px solid ${RULE}`,
    paddingBottom: "16px",
    marginBottom: "20px",
  });
  appendLabelValue(details, label("Entry date"), formatDate(snapshot.entryDate));
  appendLabelValue(details, label("Payment method"), label(snapshot.paymentMethod));
  if (snapshot.voucherNumber) appendLabelValue(details, label("Voucher number"), snapshot.voucherNumber);
  if (snapshot.customerName || snapshot.customerPhone) {
    appendLabelValue(details, label("Bill to"), [snapshot.customerName, snapshot.customerPhone].filter(Boolean).join("\n"), "100%");
  }
  root.append(details);

  const descriptionHeader = setStyles(element("div"), {
    display: "flex",
    justifyContent: "space-between",
    gap: "24px",
    color: MUTED,
    fontSize: "12px",
    fontWeight: "600",
    paddingBottom: "8px",
  });
  descriptionHeader.append(element("span", label("Description")), element("span", label("Amount")));
  root.append(descriptionHeader);

  const descriptionRow = setStyles(element("div"), {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "24px",
    borderBottom: `1px solid ${RULE}`,
    padding: "16px 0",
  });
  descriptionRow.append(
    element("div", snapshot.description || label("Cash entry"), {
      flex: "1",
      minWidth: "0",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
    }),
    element("strong", formatMoney(snapshot.amount), { flex: "0 0 auto", whiteSpace: "nowrap" }),
  );
  root.append(descriptionRow);

  if (snapshot.invest !== undefined && snapshot.profit !== undefined) {
    appendInvoiceTotal(root, label("Cost"), formatMoney(snapshot.invest));
    appendInvoiceTotal(root, label("Profit"), formatMoney(snapshot.profit));
  }
  if (snapshot.tax.enabled) {
    appendInvoiceTotal(
      root,
      label("GST ({rate}%)", { rate: Number.isFinite(snapshot.tax.rate) ? snapshot.tax.rate : 0 }),
      formatMoney(snapshot.tax.amount),
    );
  }
  const total = setStyles(element("div"), {
    display: "flex",
    justifyContent: "space-between",
    gap: "20px",
    borderTop: `2px solid ${NAVY}`,
    marginTop: "16px",
    paddingTop: "16px",
    color: NAVY,
    fontSize: "18px",
    fontWeight: "700",
  });
  total.append(
    element("span", label("Total")),
    element("span", formatMoney(snapshot.amount + (snapshot.tax.enabled ? snapshot.tax.amount : 0))),
  );
  root.append(total);
  root.append(element("p", label("Invoice {number}", { number: snapshot.invoiceNumber }), {
    margin: "32px 0 0",
    borderTop: `1px solid ${RULE}`,
    paddingTop: "14px",
    color: MUTED,
    fontSize: "11px",
  }));
  return root;
}

function appendInvoiceTotal(root: HTMLElement, title: string, value: string): void {
  const row = setStyles(element("div"), {
    display: "flex",
    justifyContent: "space-between",
    gap: "20px",
    borderBottom: `1px solid ${RULE}`,
    padding: "11px 0",
  });
  row.append(element("span", title), element("span", value));
  root.append(row);
}

function makeReportPages(snapshot: ReportPdfSnapshot): HTMLDivElement[] {
  const periodKey = snapshot.period === "daily"
    ? "Daily report"
    : snapshot.period === "weekly"
      ? "Weekly report"
      : snapshot.period === "monthly"
        ? "Monthly report"
        : "Financial year report";
  const periodTitle = label(periodKey);
  const generatedLabel = formatDate(snapshot.generatedAt ?? new Date().toISOString());
  const pages: HTMLDivElement[] = [];
  let page = createReportPage(false);
  let body = page.querySelector<HTMLElement>("[data-report-body]")!;
  pages.push(page);

  function createReportPage(continued: boolean): HTMLDivElement {
    const root = makeCanvasRoot();
    root.style.height = `${PAGE_HEIGHT}px`;
    root.style.position = "relative";
    root.style.paddingBottom = "54px";
    addStoreHeader(root, snapshot.storeName, snapshot.storeAddress ?? "", snapshot.storeContact ?? "", continued ? undefined : snapshot.logoUrl);
    addDocumentHeading(root, `${periodTitle}${continued ? ` (${label(PDF_LABEL_KEYS.continued)})` : ""}`, `${snapshot.pdfPeriodLabel ?? snapshot.periodLabel} · ${label("Generated")}: ${generatedLabel}`);
    const content = setStyles(element("div"), {
      height: "735px",
      overflow: "hidden",
    });
    content.dataset.reportBody = "true";
    root.append(content);
    appendExportRoot(root);
    return root;
  }

  function newPage(): void {
    page = createReportPage(true);
    body = page.querySelector<HTMLElement>("[data-report-body]")!;
    pages.push(page);
  }

  function addBlock(node: HTMLElement, sectionTitle?: string): void {
    body.append(node);
    if (body.scrollHeight <= body.clientHeight) return;
    node.remove();
    newPage();
    if (sectionTitle) body.append(makeSectionTitle(sectionTitle));
    body.append(node);
  }

  addBlock(makeSectionTitle(label(PDF_LABEL_KEYS.summary)));
  const totals = snapshot.entries.reduce((result, entry) => ({
    invest: result.invest + (Number.isFinite(entry.invest) ? entry.invest : 0),
    revenue: result.revenue + (Number.isFinite(entry.revenue) ? entry.revenue : 0),
    profit: result.profit + (Number.isFinite(entry.revenue) ? entry.revenue : 0) - (Number.isFinite(entry.invest) ? entry.invest : 0),
  }), { invest: 0, revenue: 0, profit: 0 });
  const metrics = [
    [label("Entries"), String(snapshot.entries.length)],
    [label("Income (Sales)"), formatMoney(totals.revenue)],
    [label("Cost (Expense)"), formatMoney(totals.invest)],
    [label("Profit"), formatMoney(totals.profit)],
    [label("Opening balance"), formatBalance(snapshot.openingBalance, formatMoney)],
    [label("Closing balance"), formatBalance(snapshot.closingBalance, formatMoney)],
  ];
  const metricGrid = setStyles(element("div"), {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    columnGap: "30px",
    rowGap: "12px",
    marginBottom: "20px",
  });
  for (const [name, value] of metrics) {
    const cell = setStyles(element("div"), { borderBottom: `1px solid ${RULE}`, padding: "4px 0 10px" });
    cell.append(element("p", name, { margin: "0", color: MUTED, fontSize: "12px" }));
    cell.append(element("p", value, { margin: "3px 0 0", color: NAVY, fontSize: "16px", fontWeight: "700" }));
    metricGrid.append(cell);
  }
  addBlock(metricGrid);
  if (snapshot.period === "monthly") {
    addBlock(makeSectionTitle(label("Money in vs Money out")));
    addBlock(makeReportFlowBars(totals.revenue, totals.invest));
    addBlock(makeSectionTitle(label(PDF_LABEL_KEYS.categoryBreakdown)));
    addBlock(makeReportCategoryBars(snapshot.entries));
  }
  const groupRows = (title: string, key: "category" | "paymentMethod") => {
    const groups = new Map<string, { invest: number; revenue: number; profit: number; amount: number }>();
    for (const entry of snapshot.entries) {
      const groupName = entry[key].trim() || label(PDF_LABEL_KEYS.unspecified);
      const values = groups.get(groupName) ?? { invest: 0, revenue: 0, profit: 0, amount: 0 };
      values.invest += Number.isFinite(entry.invest) ? entry.invest : 0;
      values.revenue += Number.isFinite(entry.revenue) ? entry.revenue : 0;
      values.profit += (Number.isFinite(entry.revenue) ? entry.revenue : 0) - (Number.isFinite(entry.invest) ? entry.invest : 0);
      values.amount += Number.isFinite(entry.amount) ? entry.amount : 0;
      groups.set(groupName, values);
    }
    addBlock(makeSectionTitle(title));
    if (!groups.size) {
      addBlock(element("p", label(PDF_LABEL_KEYS.noEntries), { margin: "0 0 12px", color: MUTED }));
      return;
    }
    for (const [name, values] of groups) {
      const row = setStyles(element("div"), {
        display: "grid",
        gridTemplateColumns: "minmax(120px, 1.4fr) repeat(2, minmax(90px, 1fr))",
        gap: "8px 14px",
        borderBottom: `1px solid ${RULE}`,
        padding: "10px 0",
        fontSize: "11px",
      });
      row.append(element("strong", label(name), { overflowWrap: "anywhere" }));
      row.append(makeMiniValue(label("Cost (Expense)"), formatMoney(values.invest)));
      row.append(makeMiniValue(label("Income (Sales)"), formatMoney(values.revenue)));
      row.append(makeMiniValue(label("Profit"), formatMoney(values.profit)));
      addBlock(row, title);
    }
    addBlock(element("div", undefined, { height: "12px" }));
  };

  if (snapshot.period !== "monthly") groupRows(label(PDF_LABEL_KEYS.categoryBreakdown), "category");
  groupRows(label("Payment breakdown"), "paymentMethod");
  addBlock(makeSectionTitle(label(PDF_LABEL_KEYS.lineItems)));
  if (!snapshot.entries.length) {
    addBlock(element("p", label(PDF_LABEL_KEYS.noEntries), { margin: "0", color: MUTED }));
  }
  for (const entry of snapshot.entries) {
    const row = setStyles(element("div"), {
      borderBottom: `1px solid ${RULE}`,
      padding: "10px 0",
      fontSize: "11px",
    });
    const heading = setStyles(element("div"), {
      display: "flex",
      justifyContent: "space-between",
      gap: "12px",
      color: MUTED,
      marginBottom: "4px",
    });
    heading.append(element("span", formatDate(entry.date)), element("span", label(entry.paymentMethod)));
    row.append(heading);
    row.append(element("p", `${entry.description || label(PDF_LABEL_KEYS.cashEntry)} · ${label(entry.category || PDF_LABEL_KEYS.unspecified)}`, {
      margin: "0 0 6px",
      color: INK,
      fontWeight: "600",
    }));
    const values = setStyles(element("div"), { display: "flex", flexWrap: "wrap", gap: "5px 16px", color: MUTED });
    values.append(
      element("span", `${label("Cost (Expense)")}: ${formatMoney(entry.invest)}`),
      element("span", `${label("Income (Sales)")}: ${formatMoney(entry.revenue)}`),
      element("span", `${label("Profit")}: ${formatMoney(entry.profit)}`),
    );
    row.append(values);
    addBlock(row, label("Line items"));
  }
  return pages;
}

function makeReportFlowBars(moneyIn: number, moneyOut: number): HTMLElement {
  const wrapper = setStyles(element("div"), {
    display: "grid",
    gap: "12px",
    marginBottom: "8px",
  });
  const maximum = Math.max(Math.abs(moneyIn), Math.abs(moneyOut), 1);
  for (const item of [
    { label: "Money in", value: moneyIn, color: "#61A9BD" },
    { label: "Money out", value: moneyOut, color: "#E98E2E" },
  ]) {
    const row = setStyles(element("div"), {
      display: "grid",
      gridTemplateColumns: "100px minmax(0, 1fr) 120px",
      alignItems: "center",
      gap: "12px",
    });
    row.append(element("span", label(item.label), { color: MUTED, fontSize: "11px" }));
    const track = setStyles(element("div"), {
      height: "16px",
      background: "#eef2f4",
      borderRadius: "3px",
      overflow: "hidden",
    });
    track.append(setStyles(element("div"), {
      height: "100%",
      width: `${Math.max(item.value ? 3 : 0, Math.abs(item.value) / maximum * 100)}%`,
      background: item.color,
    }));
    row.append(track, setStyles(element("strong", formatMoney(item.value)), {
      textAlign: "right",
      fontSize: "11px",
    }));
    wrapper.append(row);
  }
  return wrapper;
}

function makeReportCategoryBars(entries: ReportEntrySnapshot[]): HTMLElement {
  const totals = new Map<string, number>();
  for (const entry of entries) totals.set(entry.category || label(PDF_LABEL_KEYS.unspecified), (totals.get(entry.category || label(PDF_LABEL_KEYS.unspecified)) ?? 0) + Math.max(0, entry.invest));
  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const visible = sorted.slice(0, 8);
  const wrapper = setStyles(element("div"), { display: "grid", gap: "7px", marginBottom: "8px" });
  if (sorted.length > visible.length) {
    wrapper.append(element("p", `Top ${visible.length} of ${sorted.length} categories by Cost (Expense).`, {
      margin: "0 0 3px",
      color: MUTED,
      fontSize: "10px",
    }));
  }
  if (!visible.length) {
    wrapper.append(element("p", label(PDF_LABEL_KEYS.noEntries), { margin: "0", color: MUTED }));
    return wrapper;
  }
  const maximum = Math.max(...visible.map(([, amount]) => Math.abs(amount)), 1);
  visible.forEach(([name, amount], index) => {
    const row = setStyles(element("div"), {
      display: "grid",
      gridTemplateColumns: "140px minmax(0, 1fr) 120px",
      gap: "10px",
      alignItems: "center",
    });
    row.append(element("span", name, { overflowWrap: "anywhere", fontSize: "10px" }));
    const track = setStyles(element("div"), {
      height: "13px",
      background: "#eef2f4",
      borderRadius: "3px",
      overflow: "hidden",
    });
    const colors = ["#61A9BD", "#E98E2E", "#44986D", "#1F74AD", "#DD83C9", "#9267C6", "#8D6C5B", "#D8524F"];
    track.append(setStyles(element("div"), {
      height: "100%",
      width: `${Math.max(2, Math.abs(amount) / maximum * 100)}%`,
      background: colors[index % colors.length],
    }));
    row.append(track, setStyles(element("strong", formatMoney(amount)), { textAlign: "right", fontSize: "10px" }));
    wrapper.append(row);
  });
  return wrapper;
}

function makeSectionTitle(title: string): HTMLElement {
  return element("h3", title, {
    margin: "14px 0 8px",
    paddingBottom: "6px",
    borderBottom: `1px solid ${RULE}`,
    color: NAVY,
    fontSize: "15px",
    lineHeight: "1.5",
  });
}

function makeMiniValue(title: string, value: string): HTMLElement {
  const cell = setStyles(element("div"), { minWidth: "0", overflowWrap: "anywhere" });
  cell.append(
    element("span", `${title}: `, { color: MUTED }),
    element("strong", value, { fontWeight: "600" }),
  );
  return cell;
}

function makeLedgerPages(snapshot: LedgerSnapshot): HTMLDivElement[] {
  const rowsPerPage = 12;
  const pageCount = Math.max(1, Math.ceil(snapshot.lines.length / rowsPerPage));
  const pages: HTMLDivElement[] = [];
  const generatedLabel = formatDate(snapshot.generatedAt ?? new Date().toISOString());

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
    const root = makeCanvasRoot();
    root.style.height = `${PAGE_HEIGHT}px`;
    root.style.position = "relative";
    root.style.paddingBottom = "56px";
    addStoreHeader(root, snapshot.storeName, snapshot.storeAddress ?? "", snapshot.storeContact ?? "", snapshot.logoUrl);
    addDocumentHeading(
      root,
      `${label("Ledger statement")}${pageCount > 1 ? ` · ${pageIndex + 1}/${pageCount}` : ""}`,
      `${snapshot.periodLabel} · ${label("Generated")}: ${generatedLabel}`,
    );

    if (pageIndex === 0) {
      const summary = setStyles(element("div"), {
        display: "grid",
        gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
        gap: "8px 24px",
        marginBottom: "18px",
      });
      const values = [
        [label("Opening balance"), formatBalance(snapshot.openingBalance, formatMoney)],
        [label("Money in"), formatMoney(snapshot.inflows)],
        [label("Money out"), formatMoney(snapshot.outflows)],
        [label("Closing balance"), formatBalance(snapshot.closingBalance, formatMoney)],
      ];
      for (const [title, value] of values) {
        const cell = setStyles(element("div"), { borderBottom: `1px solid ${RULE}`, padding: "6px 0" });
        cell.append(
          element("p", title, { margin: "0", color: MUTED, fontSize: "11px" }),
          element("p", value, { margin: "3px 0 0", color: NAVY, fontWeight: "700" }),
        );
        summary.append(cell);
      }
      root.append(summary);
    }

    const table = setStyles(element("div"), { width: "100%", fontSize: "10px" });
    const columns = [
      label("Date"),
      label("Description"),
      label("Account"),
      label("Voucher"),
      label("Debit"),
      label("Credit"),
      label("Running balance"),
    ];
    const gridColumns = "82px minmax(120px, 1.6fr) minmax(82px, 1fr) 70px 75px 75px 90px";
    const header = setStyles(element("div"), {
      display: "grid",
      gridTemplateColumns: gridColumns,
      gap: "7px",
      borderBottom: `2px solid ${NAVY}`,
      padding: "7px 0",
      color: MUTED,
      fontWeight: "700",
    });
    for (const column of columns) header.append(element("span", column, { overflowWrap: "anywhere" }));
    table.append(header);

    const start = pageIndex * rowsPerPage;
    for (const line of snapshot.lines.slice(start, start + rowsPerPage)) {
      const row = setStyles(element("div"), {
        display: "grid",
        gridTemplateColumns: gridColumns,
        gap: "7px",
        borderBottom: `1px solid ${RULE}`,
        padding: "8px 0",
        alignItems: "start",
      });
      const values = [
        formatDate(line.date),
        line.particulars || label("No description"),
        label(line.account),
        line.voucherNumber || "—",
        line.debit ? formatMoney(line.debit) : "—",
        line.credit ? formatMoney(line.credit) : "—",
        formatBalance(line.balance, formatMoney),
      ];
      values.forEach((value, index) => row.append(element("span", value, {
        overflowWrap: "anywhere",
        textAlign: index >= 4 ? "right" : "left",
      })));
      table.append(row);
    }

    if (!snapshot.lines.length) {
      table.append(element("p", label("No entries in this period."), {
        margin: "16px 0",
        color: MUTED,
      }));
    }
    root.append(table);
    appendExportRoot(root);
    pages.push(root);
  }

  return pages;
}

function appendExportRoot(root: HTMLElement): void {
  root.dataset.pdfExportRoot = "true";
  Object.assign(root.style, {
    position: "fixed",
    left: "-10000px",
    top: "0",
    zIndex: "-1",
  });
  document.body.append(root);
}

function removeExportRoots(): void {
  document.querySelectorAll("[data-pdf-export-root='true']").forEach(node => node.remove());
}

export async function exportInvoicePdf(snapshot: InvoiceSnapshot): Promise<void> {
  removeExportRoots();
  const root = makeInvoiceElement(snapshot);
  appendExportRoot(root);
  try {
    await exportElementPdf(root, `${filenamePart(snapshot.invoiceNumber)}.pdf`, 2);
  } finally {
    root.remove();
  }
}

export async function exportReportPdf(snapshot: ReportPdfSnapshot): Promise<void> {
  removeExportRoots();
  const pages = makeReportPages(snapshot);
  try {
    await exportElementPagesPdf(pages, `${filenamePart(snapshot.storeName)}-${snapshot.period}-${filenamePart(snapshot.periodLabel)}.pdf`, 1.8);
  } finally {
    pages.forEach(page => page.remove());
  }
}

export async function exportCashbookDayPdf(
  snapshot: Omit<ReportSnapshot, "period">,
): Promise<void> {
  await exportReportPdf({ ...snapshot, period: "daily" });
}

export async function exportLedgerPdf(snapshot: LedgerSnapshot): Promise<void> {
  removeExportRoots();
  const pages = makeLedgerPages(snapshot);
  try {
    await exportElementPagesPdf(
      pages,
      `${filenamePart(snapshot.storeName)}-ledger-${filenamePart(snapshot.periodLabel)}.pdf`,
      1.8,
    );
  } finally {
    pages.forEach(page => page.remove());
  }
}

export function exportReportCsv(snapshot: ReportSnapshot): void {
  const csv = buildReportCsv(snapshot);
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${filenamePart(snapshot.storeName)}-${snapshot.period}-${filenamePart(snapshot.periodLabel)}.csv`;
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
