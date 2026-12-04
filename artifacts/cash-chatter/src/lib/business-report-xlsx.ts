import ExcelJS from "exceljs";

type ExportRow = Record<string, unknown>;

export interface BusinessReportWorkbookData {
  generatedAt: string;
  shopName: string;
  entries: ExportRow[];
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
  transactions: ExportRow[];
  journal: ExportRow[];
  categories: ExportRow[];
  parties: ExportRow[];
  monthly: ExportRow[];
  gstRates: ExportRow[];
}

type Column = { key: string; title: string; width?: number; money?: boolean; date?: boolean; percent?: boolean };

const HEADER_FILL = "FF17304C";
const HEADER_TEXT = "FFFFFFFF";
const GRID = "FFD7DCE0";
const BAND = "FFEAF0F4";
const MUTED = "FF66717D";
const MONEY_FORMATS: Record<"INR" | "USD", string> = {
  INR: "₹#,##0.00;[Red]-₹#,##0.00",
  USD: "$#,##0.00;[Red]-$#,##0.00",
};

function dateValue(value: unknown): unknown {
  if (value instanceof Date) return value;
  if (typeof value !== "string") return value ?? "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) {
    const monthMatch = /^(\d{4})-(\d{2})$/.exec(value);
    return monthMatch
      ? new Date(Date.UTC(Number(monthMatch[1]), Number(monthMatch[2]) - 1, 1))
      : value;
  }
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

function reportDate(value: string): Date {
  const parsed = dateValue(value);
  return parsed instanceof Date ? parsed : new Date(value);
}

function periodLabel(startDate: string, endDate: string): string {
  const fmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  return `${fmt.format(reportDate(startDate))} – ${fmt.format(reportDate(endDate))}`;
}

function amount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function side(value: number, expected?: "DR" | "CR"): "DR" | "CR" {
  return expected ?? (value < 0 ? "CR" : "DR");
}

function entryType(value: unknown): string {
  const type = String(value ?? "").toLowerCase();
  return type === "income" ? "Income (Sales)" : type === "expense" ? "Cost (Expense)" : String(value ?? "");
}

function titleStyle(row: ExcelJS.Row): void {
  row.height = 34;
  row.eachCell(cell => {
    cell.font = { bold: true, size: 16, color: { argb: HEADER_TEXT } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });
}

function sectionStyle(row: ExcelJS.Row): void {
  row.height = 25;
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: HEADER_TEXT } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: "middle" };
  });
}

function styleTableHeader(row: ExcelJS.Row): void {
  row.height = 32;
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: HEADER_TEXT } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = { bottom: { style: "medium", color: { argb: GRID } } };
  });
}

function configurePrint(sheet: ExcelJS.Worksheet, headerRow = 6): void {
  sheet.views = [{ state: "frozen", ySplit: headerRow }];
  sheet.pageSetup = {
    paperSize: 9,
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: `1:${headerRow}`,
    margins: { left: 0.25, right: 0.25, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
  };
  sheet.headerFooter = { oddFooter: "&LCash Chatter&CPage &P of &N" };
  sheet.properties.defaultRowHeight = 22;
}

function addReportHeader(
  sheet: ExcelJS.Worksheet,
  columns: Column[],
  shopName: string,
  period: string,
  generatedAt: Date,
  reportName: string,
): void {
  const lastColumn = columns.length;
  sheet.mergeCells(1, 1, 1, lastColumn);
  sheet.getCell(1, 1).value = `Cash Chatter · ${reportName}`;
  titleStyle(sheet.getRow(1));
  sheet.getRow(2).values = ["Shop", shopName];
  sheet.getRow(3).values = ["Report", reportName];
  sheet.getRow(4).values = ["Period", period];
  sheet.getRow(5).values = ["Generated", generatedAt];
  sheet.getCell(5, 2).numFmt = "dd mmm yyyy, hh:mm";
  for (const rowNumber of [2, 3, 4, 5]) {
    sheet.getCell(rowNumber, 1).font = { bold: true, color: { argb: MUTED } };
  }
  sheet.mergeCells(2, 2, 2, Math.min(3, lastColumn));
  sheet.mergeCells(3, 2, 3, Math.min(3, lastColumn));
  sheet.mergeCells(4, 2, 4, Math.min(3, lastColumn));
  sheet.mergeCells(5, 2, 5, Math.min(3, lastColumn));
  sheet.getRow(6).values = columns.map(column => column.title);
  styleTableHeader(sheet.getRow(6));
  configurePrint(sheet, 6);
}

function addRows(
  sheet: ExcelJS.Worksheet,
  columns: Column[],
  rows: Array<Record<string, unknown>>,
  moneyFormat: string,
  totals?: Record<string, unknown>,
): void {
  sheet.columns = columns.map(column => ({ key: column.key, width: column.width ?? 18 }));
  const dataStartRow = 7;
  for (const item of rows) {
    const row = sheet.addRow(columns.map(column => {
      const value = item[column.key];
      if (column.date) return dateValue(value);
      return value ?? "";
    }));
    styleDataRow(row, columns, moneyFormat, row.number % 2 === 1);
  }
  if (totals) {
    const row = sheet.addRow(columns.map(column => totals[column.key] ?? ""));
    row.height = 26;
    row.eachCell(cell => {
      cell.font = { bold: true, color: { argb: HEADER_FILL } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BAND } };
      cell.border = { top: { style: "medium", color: { argb: GRID } } };
    });
    styleDataRow(row, columns, moneyFormat, false);
  }
  const lastRow = Math.max(6, 6 + rows.length + (totals ? 1 : 0));
  if (columns.length) {
    sheet.autoFilter = { from: { row: 6, column: 1 }, to: { row: Math.max(6, 6 + rows.length), column: columns.length } };
  }
  sheet.eachRow({ includeEmpty: false }, row => {
    if (row.number >= 7 && row.number <= lastRow) {
      row.eachCell(cell => { cell.border = { bottom: { style: "hair", color: { argb: GRID } } }; });
    }
  });
}

function styleDataRow(row: ExcelJS.Row, columns: Column[], moneyFormat: string, striped: boolean): void {
  let maxLines = 1;
  row.eachCell((cell, index) => {
    const column = columns[index - 1];
    const wraps = !column.money && !column.percent && !column.date;
    const textLength = String(cell.value ?? "").length;
    if (wraps) maxLines = Math.max(maxLines, Math.ceil(textLength / Math.max(8, column.width ?? 18)));
    cell.alignment = {
      vertical: "top",
      wrapText: wraps,
      horizontal: column.money ? "right" : "left",
    };
    if (column.date) cell.numFmt = "dd mmm yyyy";
    if (column.money) cell.numFmt = moneyFormat;
    if (column.percent) cell.numFmt = "0.00%";
    if (striped) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F7F9" } };
  });
  row.height = Math.min(400, Math.max(22, maxLines * 16));
}

function makeTableSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  reportName: string,
  shopName: string,
  period: string,
  generatedAt: Date,
  columns: Column[],
  rows: Array<Record<string, unknown>>,
  moneyFormat: string,
  totals?: Record<string, unknown>,
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name);
  addReportHeader(sheet, columns, shopName, period, generatedAt, reportName);
  addRows(sheet, columns, rows, moneyFormat, totals);
  return sheet;
}

export function buildBusinessReportWorkbook(
  data: BusinessReportWorkbookData,
  currency: "INR" | "USD",
  startDate: string,
  endDate: string,
): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const generatedAt = new Date(data.generatedAt);
  const period = periodLabel(startDate, endDate);
  const moneyFormat = MONEY_FORMATS[currency];
  const reportName = "Business report";
  workbook.creator = "Cash Chatter";
  workbook.created = generatedAt;
  workbook.subject = reportName;
  workbook.title = `${data.shopName} ${reportName}`;

  const summary = workbook.addWorksheet("Summary");
  summary.columns = [
    { width: 27 }, { width: 22 }, { width: 26 },
    { width: 22 }, { width: 30 }, { width: 22 },
  ];
  summary.mergeCells("A1:F1");
  summary.getCell("A1").value = `Cash Chatter · ${reportName}`;
  titleStyle(summary.getRow(1));
  summary.getRow(2).values = ["Shop", data.shopName, "", "Report", reportName, ""];
  summary.getRow(3).values = ["Period", period, "", "Generated", generatedAt, ""];
  summary.getRow(4).values = ["Currency", currency === "INR" ? "₹ INR" : "$ USD"];
  summary.mergeCells("B2:C2");
  summary.mergeCells("E2:F2");
  summary.mergeCells("B3:C3");
  summary.mergeCells("E3:F3");
  summary.getCell("E3").numFmt = "dd mmm yyyy, hh:mm";
  for (const cell of ["A2", "D2", "A3", "D3", "A4"]) summary.getCell(cell).font = { bold: true, color: { argb: MUTED } };

  summary.mergeCells("A5:B5");
  summary.mergeCells("C5:D5");
  summary.mergeCells("E5:F5");
  summary.getCell("A5").value = "Profit";
  summary.getCell("C5").value = "Money flow";
  summary.getCell("E5").value = "Balances";
  sectionStyle(summary.getRow(5));

  const inSide = side(data.summary.openingBalance);
  const outSide = side(data.summary.closingBalance, data.summary.balanceSide === "CR" ? "CR" : undefined);
  const balanceRows: Array<[string, number, string, number, string, number]> = [
    ["Income (Sales)", amount(data.summary.income), "Opening balance", Math.abs(amount(data.summary.openingBalance)), "Cash (DR)", Math.abs(amount(data.summary.cashBalance))],
    ["Cost (Expense)", amount(data.summary.expense), "In", amount(data.summary.moneyIn), "Bank / UPI (DR)", Math.abs(amount(data.summary.bankBalance))],
    ["Profit", amount(data.summary.income) - amount(data.summary.expense), "Out", amount(data.summary.moneyOut), "Customer receivable (DR)", amount(data.summary.receivable)],
    ["", 0, "Closing balance", Math.abs(amount(data.summary.closingBalance)), "Supplier payable (CR)", Math.abs(amount(data.summary.payable))],
  ];
  balanceRows.forEach((values, index) => {
    const rowNumber = 6 + index;
    summary.getRow(rowNumber).values = [
      values[0], values[1], values[2], values[3], values[4], values[5],
    ];
    summary.getCell(rowNumber, 2).numFmt = moneyFormat;
    summary.getCell(rowNumber, 4).numFmt = moneyFormat;
    summary.getCell(rowNumber, 6).numFmt = moneyFormat;
    summary.getCell(rowNumber, 1).alignment = { wrapText: true, vertical: "top" };
    summary.getCell(rowNumber, 3).alignment = { wrapText: true, vertical: "top" };
    summary.getCell(rowNumber, 5).alignment = { wrapText: true, vertical: "top" };
    if (index % 2 === 1) {
      summary.getRow(rowNumber).eachCell(cell => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F7F9" } }; });
    }
    summary.getRow(rowNumber).eachCell(cell => { cell.border = { bottom: { style: "hair", color: { argb: GRID } } }; });
  });
  summary.getCell("C6").value = `Opening balance (${inSide})`;
  summary.getCell("C9").value = `Closing balance (${outSide})`;
  summary.getCell("A8").font = { bold: true };
  summary.getCell("B8").font = { bold: true };
  summary.getCell("D9").font = { bold: true };
  summary.views = [{ state: "frozen", ySplit: 5 }];
  summary.pageSetup = {
    paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 1,
    printTitlesRow: "1:5",
    margins: { left: 0.25, right: 0.25, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
  };
  summary.headerFooter = { oddFooter: "&LCash Chatter&CPage &P of &N" };

  if (data.summary.hasGst) {
    summary.mergeCells("A11:F11");
    summary.getCell("A11").value = "GST";
    sectionStyle(summary.getRow(11));
    summary.mergeCells("A12:C12");
    summary.getCell("A12").value = "Estimated GST payable (check with your CA)";
    summary.getCell("D12").value = amount(data.summary.estimatedGstPayable);
    summary.getCell("D12").numFmt = moneyFormat;
    summary.getCell("E12").value = "Output GST";
    summary.getCell("F12").value = amount(data.summary.outputGst);
    summary.getCell("F12").numFmt = moneyFormat;
    summary.getCell("E13").value = "Input GST";
    summary.getCell("F13").value = amount(data.summary.inputGst);
    summary.getCell("F13").numFmt = moneyFormat;
  }

  const categoryByEntryId = new Map<number, string>();
  for (const transaction of data.transactions) {
    const entryId = Number(transaction.entryId);
    if (Number.isFinite(entryId) && !categoryByEntryId.has(entryId)) {
      categoryByEntryId.set(entryId, String(transaction.category ?? "Uncategorized"));
    }
  }
  const entries = data.entries.map(entry => {
    const id = Number(entry.id);
    const attached = Boolean(entry.imageUrl || entry.receiptUrl || entry.receiptImageUrl);
    return {
      date: dateValue(entry.date),
      description: String(entry.description ?? ""),
      party: String(entry.party ?? ""),
      category: categoryByEntryId.get(id) ?? "Uncategorized",
      type: entryType(entry.type),
      paymentMethod: String(entry.paymentMethod ?? ""),
      total: amount(entry.totalAmount ?? entry.amount),
      paid: amount(entry.amountPaid),
      due: amount(entry.amountDue),
      receiptAttached: attached ? "Yes" : "No",
      rawDate: entry.date,
    };
  });
  const totalEntries = entries.reduce((total, row) => total + amount(row.total), 0);
  const totalPaid = entries.reduce((total, row) => total + amount(row.paid), 0);
  const totalDue = entries.reduce((total, row) => total + amount(row.due), 0);
  const entryColumns: Column[] = [
    { key: "date", title: "Date", date: true, width: 16 },
    { key: "description", title: "Description", width: 38 },
    { key: "party", title: "Party", width: 25 },
    { key: "category", title: "Category", width: 22 },
    { key: "type", title: "Type", width: 20 },
    { key: "paymentMethod", title: "Payment method", width: 20 },
    { key: "total", title: "Total", money: true, width: 18 },
    { key: "paid", title: "Paid", money: true, width: 18 },
    { key: "due", title: "Due", money: true, width: 18 },
    { key: "receiptAttached", title: "Receipt attached", width: 18 },
  ];
  makeTableSheet(workbook, "Entries", reportName, data.shopName, period, generatedAt, entryColumns, entries, moneyFormat, {
    description: "Totals",
    total: totalEntries,
    paid: totalPaid,
    due: totalDue,
  });

  const movements = [
    {
      date: reportDate(startDate), description: "Opening balance", moneyIn: 0, moneyOut: 0,
      balance: Math.abs(amount(data.summary.openingBalance)), balanceSide: side(amount(data.summary.openingBalance)),
    },
    ...data.transactions.map(row => ({
      date: row.date,
      description: String(row.description ?? ""),
      moneyIn: amount(row.moneyIn),
      moneyOut: amount(row.moneyOut),
      balance: Math.abs(amount(row.balance)),
      balanceSide: side(amount(row.balance), String(row.balanceSide ?? "") === "CR" ? "CR" : undefined),
    })),
    {
      date: reportDate(endDate), description: "Closing balance", moneyIn: 0, moneyOut: 0,
      balance: Math.abs(amount(data.summary.closingBalance)), balanceSide: side(amount(data.summary.closingBalance), outSide),
    },
  ];
  const movementColumns: Column[] = [
    { key: "date", title: "Date", date: true, width: 16 },
    { key: "description", title: "Description", width: 38 },
    { key: "moneyIn", title: "Money in", money: true, width: 18 },
    { key: "moneyOut", title: "Money out", money: true, width: 18 },
    { key: "balance", title: "Balance", money: true, width: 18 },
    { key: "balanceSide", title: "DR/CR", width: 12 },
  ];
  makeTableSheet(workbook, "Cash movements", reportName, data.shopName, period, generatedAt, movementColumns, movements, moneyFormat, {
    description: "Totals",
    moneyIn: amount(data.summary.moneyIn),
    moneyOut: amount(data.summary.moneyOut),
    balance: Math.abs(amount(data.summary.closingBalance)),
    balanceSide: outSide,
  });

  const journalRows = data.journal.map(row => ({
    date: row.date,
    voucherNumber: String(row.voucherNumber ?? ""),
    account: String(row.account ?? ""),
    debit: amount(row.debit),
    credit: amount(row.credit),
  }));
  const journalDebit = journalRows.reduce((total, row) => total + row.debit, 0);
  const journalCredit = journalRows.reduce((total, row) => total + row.credit, 0);
  makeTableSheet(workbook, "Journal", reportName, data.shopName, period, generatedAt, [
    { key: "date", title: "Date", date: true, width: 16 },
    { key: "voucherNumber", title: "Voucher No", width: 22 },
    { key: "account", title: "Account", width: 30 },
    { key: "debit", title: "Debit", money: true, width: 18 },
    { key: "credit", title: "Credit", money: true, width: 18 },
  ], journalRows, moneyFormat, { voucherNumber: "Totals", debit: journalDebit, credit: journalCredit });

  const entryCountByCategory = new Map<string, number>();
  for (const entry of entries) {
    const name = String(entry.category || "Uncategorized");
    entryCountByCategory.set(name, (entryCountByCategory.get(name) ?? 0) + 1);
  }
  const categoryTotals = data.categories.reduce((sum, row) => sum + amount(row.expense), 0);
  const categoryRows = data.categories.map(row => {
    const name = String(row.category ?? "Uncategorized");
    const total = amount(row.expense);
    return {
      category: name,
      entries: entryCountByCategory.get(name) ?? 0,
      total,
      percentOfTotal: categoryTotals ? total / categoryTotals : 0,
    };
  });
  makeTableSheet(workbook, "Categories", reportName, data.shopName, period, generatedAt, [
    { key: "category", title: "Category", width: 30 },
    { key: "entries", title: "Entries", width: 14 },
    { key: "total", title: "Total", money: true, width: 18 },
    { key: "percentOfTotal", title: "% of total", percent: true, width: 16 },
  ], categoryRows, moneyFormat, {
    category: "Totals",
    entries: categoryRows.reduce((sum, row) => sum + Number(row.entries), 0),
    total: categoryTotals,
    percentOfTotal: categoryTotals ? 1 : 0,
  });

  const partyRows = data.parties.map(row => {
    const type = String(row.type ?? "").toLowerCase();
    return {
      party: `${type === "customer" ? "Customer" : "Supplier"}: ${String(row.party ?? "Unspecified")}`,
      billed: amount(row.billed),
      paid: amount(row.paid),
      amountDue: Math.abs(amount(row.amountDue ?? row.receivable ?? row.payable)),
      balanceSide: type === "customer" ? "DR" : "CR",
    };
  });
  makeTableSheet(workbook, "Customers and suppliers", reportName, data.shopName, period, generatedAt, [
    { key: "party", title: "Party", width: 36 },
    { key: "billed", title: "Billed", money: true, width: 20 },
    { key: "paid", title: "Paid", money: true, width: 20 },
    { key: "amountDue", title: "Amount due", money: true, width: 20 },
    { key: "balanceSide", title: "DR/CR", width: 12 },
  ], partyRows, moneyFormat);

  const monthlyRows = data.monthly.map(row => ({
    month: row.month,
    income: amount(row.income),
    cost: amount(row.expense),
    profit: amount(row.income) - amount(row.expense),
    outputGst: amount(row.outputGst),
    inputGst: amount(row.inputGst),
  }));
  makeTableSheet(workbook, "Monthly", reportName, data.shopName, period, generatedAt, [
    { key: "month", title: "Month", date: true, width: 16 },
    { key: "income", title: "Income (Sales)", money: true, width: 20 },
    { key: "cost", title: "Cost (Expense)", money: true, width: 20 },
    { key: "profit", title: "Profit", money: true, width: 18 },
    ...(data.summary.hasGst ? [
      { key: "outputGst", title: "Output GST", money: true, width: 18 },
      { key: "inputGst", title: "Input GST", money: true, width: 18 },
    ] : []),
  ], monthlyRows, moneyFormat, {
    month: "Totals",
    income: monthlyRows.reduce((sum, row) => sum + row.income, 0),
    cost: monthlyRows.reduce((sum, row) => sum + row.cost, 0),
    profit: monthlyRows.reduce((sum, row) => sum + row.profit, 0),
    outputGst: data.summary.hasGst ? amount(data.summary.outputGst) : "",
    inputGst: data.summary.hasGst ? amount(data.summary.inputGst) : "",
  });

  if (data.summary.hasGst) {
    const gstRows = data.gstRates.map(row => ({
      rate: amount(row.rate) / 100,
      taxableValue: amount(row.taxableValue),
      outputGst: amount(row.outputGst),
      inputGst: amount(row.inputGst),
      cgst: amount(row.cgst),
      sgst: amount(row.sgst),
      igst: amount(row.igst),
    }));
    makeTableSheet(workbook, "GST rates", reportName, data.shopName, period, generatedAt, [
      { key: "rate", title: "GST rate", percent: true, width: 14 },
      { key: "taxableValue", title: "Taxable value", money: true, width: 20 },
      { key: "outputGst", title: "Output GST", money: true, width: 18 },
      { key: "inputGst", title: "Input GST", money: true, width: 18 },
      { key: "cgst", title: "CGST", money: true, width: 16 },
      { key: "sgst", title: "SGST", money: true, width: 16 },
      { key: "igst", title: "IGST", money: true, width: 16 },
    ], gstRows, moneyFormat);
  }

  return workbook;
}
