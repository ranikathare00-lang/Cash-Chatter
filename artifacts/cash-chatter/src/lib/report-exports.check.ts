import assert from "node:assert/strict";
import { parseReceiptText } from "./receipt-ocr.ts";
import { buildReportCsv } from "./report-csv.ts";

const receipt = parseReceiptText("Mehta General Store\nDate: 03/06/2026\nGrand Total: ₹1,234.50");
assert.deepEqual(receipt, {
  amount: 1234.5,
  date: "2026-06-03",
  description: "Mehta General Store",
  partyName: "Mehta General Store",
});

const detailedReceipt = parseReceiptText([
  "Fresh Mart",
  "Tax Invoice",
  "Date: 03/06/2026",
  "Payment Mode: UPI",
  "CGST @ 2.5% ₹12.50",
  "SGST @ 2.5% ₹12.50",
  "Grand Total: ₹525.00",
  "Category: Groceries",
].join("\n"));
assert.deepEqual(detailedReceipt, {
  amount: 525,
  date: "2026-06-03",
  description: "Fresh Mart",
  partyName: "Fresh Mart",
  paymentMethod: "UPI",
  taxPaid: 25,
  categoryName: "Groceries",
});

const incomeReceipt = parseReceiptText([
  "Sales Invoice",
  "Date: 2026-07-01",
  "Amount Received: ₹2,000.00",
  "Payment Method: Bank Transfer",
].join("\n"));
assert.equal(incomeReceipt.amount, 2000);
assert.equal(incomeReceipt.direction, "income");
assert.equal(incomeReceipt.paymentMethod, "Bank");

const itemizedReceipt = parseReceiptText([
  "Fresh Mart",
  "Tea 2 100.00 5% 210.00",
  "Snack 1 50.00 18% 59.00",
  "Grand Total: ₹269.00",
].join("\n"));
assert.deepEqual(itemizedReceipt.items, [
  { description: "Tea", quantity: 2, unitPrice: 100, gstRate: 5, lineTotal: 210 },
  { description: "Snack", quantity: 1, unitPrice: 50, gstRate: 18, lineTotal: 59 },
]);

const csv = buildReportCsv({
  period: "monthly",
  periodLabel: "June 2026",
  storeName: "Mehta, Store",
  openingBalance: 50,
  closingBalance: 119.9,
  entries: [
    { date: "2026-06-01", description: "Sale, café", category: "Sales", paymentMethod: "Cash", invest: 20.1, revenue: 100, amount: 120.1 },
    { date: "2026-06-02", description: "Stock", category: "Stock", paymentMethod: "Cash", invest: 10, revenue: 0, amount: 10 },
  ],
});
assert.ok(csv.startsWith("\uFEFF\"Date\",\"Description\",\"Category\",\"Payment method\",\"Cost / expenses (money out)\",\"Income / money in (money received)\",\"Profit\",\"Legacy total\""));
assert.ok(csv.includes("\"2026-06-01\",\"Sale, café\",\"Sales\",\"Cash\",\"20.1\",\"100\",\"79.9\",\"120.1\""));
assert.ok(csv.includes("\"2026-06-02\",\"Stock\",\"Stock\",\"Cash\",\"10\",\"0\",\"-10\",\"10\""));
console.log("Receipt parsing and report CSV checks passed");
