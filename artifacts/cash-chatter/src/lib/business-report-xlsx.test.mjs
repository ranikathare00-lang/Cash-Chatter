import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { buildBusinessReportWorkbook } from "./business-report-xlsx.ts";

const sample = {
  generatedAt: "2026-12-03T12:00:00.000Z",
  shopName: "Corner Shop",
  summary: {
    income: 100,
    expense: 20,
    profit: 80,
    openingBalance: 50,
    closingBalance: 120,
    balanceSide: "DR",
    moneyIn: 70,
    moneyOut: 0,
    cashBalance: 70,
    bankBalance: 50,
    receivable: 60,
    payable: 30,
    outputGst: 18,
    inputGst: 3.6,
    estimatedGstPayable: 14.4,
    hasGst: true,
  },
  entries: [{
    id: 11,
    date: "2026-11-30",
    description: "Counter sale",
    party: "Asha",
    type: "income",
    paymentMethod: "Cash",
    totalAmount: 100,
    amountPaid: 40,
    amountDue: 60,
    imageUrl: "/receipts/11.jpg",
  }],
  transactions: [{
    entryId: 11,
    date: "2026-11-30",
    description: "Counter sale",
    party: "Asha",
    category: "Retail",
    paymentMethod: "Cash",
    moneyIn: 40,
    moneyOut: 0,
    balance: 90,
    balanceSide: "DR",
  }],
  journal: [
    { date: "2026-11-30", voucherNumber: "V-001", account: "Cash", debit: 40, credit: 0 },
    { date: "2026-11-30", voucherNumber: "V-001", account: "Customer: Asha", debit: 60, credit: 0 },
    { date: "2026-11-30", voucherNumber: "V-001", account: "Income", debit: 0, credit: 100 },
  ],
  categories: [{ category: "Retail", expense: 20 }],
  parties: [
    { party: "Asha", type: "Customer", billed: 100, paid: 40, amountDue: 60 },
    { party: "Supply Co", type: "Supplier", billed: 50, paid: 20, amountDue: 30 },
  ],
  monthly: [{ month: "2026-11", income: 100, expense: 20, profit: 80, outputGst: 18, inputGst: 3.6 }],
  gstRates: [{ rate: 18, taxableValue: 100, outputGst: 18, inputGst: 0, cgst: 9, sgst: 9, igst: 0 }],
};

test("builds the requested structured workbook with real dates, amounts, and print metadata", async () => {
  const workbook = buildBusinessReportWorkbook(sample, "INR", "2026-11-01", "2026-11-30");
  const buffer = await workbook.xlsx.writeBuffer();
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load(buffer);

  assert.deepEqual(reopened.worksheets.map(sheet => sheet.name), [
    "Summary",
    "Entries",
    "Cash movements",
    "Journal",
    "Categories",
    "Customers and suppliers",
    "Monthly",
    "GST rates",
  ]);
  const entries = reopened.getWorksheet("Entries");
  assert.equal(entries.getCell("A6").value, "Date");
  assert.ok(entries.getCell("A7").value instanceof Date);
  assert.equal(entries.getCell("G7").value, 100);
  assert.equal(entries.getCell("J7").value, "Yes");
  assert.equal(entries.getCell("B8").value, "Totals");
  assert.equal(entries.getCell("G8").value, 100);
  assert.equal(entries.views[0].ySplit, 6);
  assert.ok(entries.autoFilter);
  assert.equal(entries.pageSetup.paperSize, 9);
  assert.equal(entries.pageSetup.fitToWidth, 1);
  assert.match(entries.headerFooter.oddFooter, /Page &P of &N/);

  const movements = reopened.getWorksheet("Cash movements");
  assert.equal(movements.getCell("B7").value, "Opening balance");
  assert.equal(movements.getCell("E7").value, 50);
  assert.equal(movements.getCell("F7").value, "DR");
  assert.equal(movements.getCell("B9").value, "Closing balance");

  const journal = reopened.getWorksheet("Journal");
  assert.equal(journal.getCell("B10").value, "Totals");
  assert.equal(journal.getCell("D10").value, 100);
  assert.equal(journal.getCell("E10").value, 100);

  const categories = reopened.getWorksheet("Categories");
  assert.equal(categories.getCell("B7").value, 1);
  assert.equal(categories.getCell("D7").value, 1);

  const parties = reopened.getWorksheet("Customers and suppliers");
  assert.equal(parties.getCell("B7").value, 100);
  assert.equal(parties.getCell("C7").value, 40);
  assert.equal(parties.getCell("E8").value, "CR");

  assert.match(String(reopened.getWorksheet("Summary").getCell("A12").value), /Estimated GST payable \(check with your CA\)/);
});

test("omits the GST worksheet and GST summary section when no period entries have GST", () => {
  const withoutGst = {
    ...sample,
    summary: { ...sample.summary, hasGst: false },
  };
  const workbook = buildBusinessReportWorkbook(withoutGst, "INR", "2026-11-30", "2026-11-30");
  assert.equal(workbook.getWorksheet("GST rates"), undefined);
  assert.equal(workbook.getWorksheet("Summary").getCell("A11").value, null);
});
