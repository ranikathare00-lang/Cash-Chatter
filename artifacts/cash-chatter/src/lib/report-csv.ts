type CsvEntry = {
  date: string;
  description: string;
  category: string;
  paymentMethod: string;
  invest: number;
  revenue: number;
  amount: number;
};

export type ReportCsvSnapshot = {
  period: "daily" | "weekly" | "monthly" | "financial-year";
  periodLabel: string;
  storeName: string;
  openingBalance: number;
  closingBalance: number;
  entries: CsvEntry[];
};

function cell(value: string | number): string {
  let text = String(value);
  if (typeof value === "string" && (/^[\t\r]/.test(text) || /^\s*[=+\-@]/.test(text))) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildReportCsv(snapshot: ReportCsvSnapshot): string {
  const rows: (string | number)[][] = [
    ["Date", "Description", "Category", "Payment method", "Cost / expenses (money out)", "Income / money in (money received)", "Profit", "Legacy total"],
    ...snapshot.entries.map(entry => [
      entry.date, entry.description, entry.category, entry.paymentMethod,
      entry.invest, entry.revenue, entry.revenue - entry.invest, entry.amount,
    ]),
  ];
  return `\uFEFF${rows.map(row => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
