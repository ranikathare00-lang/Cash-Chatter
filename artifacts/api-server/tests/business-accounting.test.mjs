import assert from "node:assert/strict";
import test from "node:test";
import { buildBusinessReport, gstBreakdown, minor } from "../src/lib/businessAccounting.ts";

const store = { id: 7, name: "Test shop", openingBalance: "1000.00" };

function row(id, business, date = "2026-04-02", overrides = {}) {
  return {
    id, storeId: 7, description: `Entry ${id}`, date, categoryId: null, imageUrl: null,
    paymentMethod: business.paymentMethod ?? "Cash", voucherNumber: `V-${id}`, business,
    invest: "0.00", profit: "0.00", total: "0.00", ...overrides,
  };
}

test("decimal parsing uses minor units and rejects excess precision", () => {
  assert.equal(minor(12.34), 1234);
  assert.equal(minor("0.01"), 1);
  assert.throws(() => minor("1.001"), /decimal places/);
  assert.throws(() => minor("1e3"), /decimal places/);
});

test("GST inclusive and exclusive calculations keep total and split tax balanced", () => {
  assert.deepEqual(gstBreakdown(118, true, 18, "inclusive", false), {
    taxableValue: 100, gstAmount: 18, totalAmount: 118, cgst: 9, sgst: 9, igst: 0,
  });
  assert.deepEqual(gstBreakdown(100, true, 18, "exclusive", true), {
    taxableValue: 100, gstAmount: 18, totalAmount: 118, cgst: 0, sgst: 0, igst: 18,
  });
  assert.equal(gstBreakdown(10, false, null).totalAmount, 10);
});

test("reports keep credit out of cash until a later dated payment", () => {
  const records = [
    row(1, {
      type: "income", currency: "INR", amount: 100, amountType: "inclusive", gstApplicable: false,
      taxableValue: 100, gstAmount: 0, totalAmount: 100, initialPaid: 0,
      payments: [{ amount: 40, date: "2026-04-05", paymentMethod: "UPI", requestId: "pay-00001" }],
      party: "Customer", paymentMethod: "Credit", dueDate: "2026-04-10", categoryId: null,
    }, "2026-04-02"),
    row(2, {
      type: "expense", currency: "INR", amount: 20, amountType: "inclusive", gstApplicable: false,
      taxableValue: 20, gstAmount: 0, totalAmount: 20, initialPaid: 20, payments: [],
      party: "Supplier", paymentMethod: "Cash", categoryId: null,
    }, "2026-04-03"),
  ];
  const report = buildBusinessReport(store, records, "2026-04-01", "2026-04-30", "INR");
  assert.equal(report.summary.openingBalance, 1000);
  assert.equal(report.summary.income, 100);
  assert.equal(report.summary.expense, 20);
  assert.equal(report.summary.profit, 80);
  assert.equal(report.summary.moneyIn, 40);
  assert.equal(report.summary.moneyOut, 20);
  assert.equal(report.summary.closingBalance, 1020);
  assert.equal(report.summary.receivable, 60);
  assert.equal(report.transactions.find(item => item.date === "2026-04-02")?.moneyIn, 0);
});

test("journal rows balance by voucher and leave GST out of profit", () => {
  const records = [
    row(1, {
      type: "income", currency: "INR", amount: 118, amountType: "inclusive", gstApplicable: true, gstRate: 18,
      taxableValue: 100, gstAmount: 18, cgst: 9, sgst: 9, igst: 0, totalAmount: 118, initialPaid: 118,
      payments: [], party: "", paymentMethod: "UPI", categoryId: null,
    }),
  ];
  const report = buildBusinessReport(store, records, "2026-04-01", "2026-04-30", "INR");
  assert.equal(report.summary.income, 100);
  assert.equal(report.summary.outputGst, 18);
  assert.equal(report.summary.moneyIn, 118);
  const totals = report.journal.reduce((sum, line) => ({
    debit: sum.debit + line.debit,
    credit: sum.credit + line.credit,
  }), { debit: 0, credit: 0 });
  assert.equal(totals.debit, totals.credit);
});

test("GST reports keep item-specific tax rates separate", () => {
  const records = [row(2, {
    type: "income", currency: "INR", amount: 328, amountType: "exclusive", gstApplicable: true, gstRate: 9.333,
    taxableValue: 300, gstAmount: 28, cgst: 0, sgst: 0, igst: 28, totalAmount: 328, initialPaid: 328,
    payments: [], party: "Customer", paymentMethod: "UPI", categoryId: null,
    items: [
      { description: "Tea", quantity: 2, unitPrice: 100, gstRate: 5, taxableValue: 200, gstAmount: 10, cgst: 0, sgst: 0, igst: 10, lineTotal: 210 },
      { description: "Snack", quantity: 1, unitPrice: 100, gstRate: 18, taxableValue: 100, gstAmount: 18, cgst: 0, sgst: 0, igst: 18, lineTotal: 118 },
    ],
  })];
  const report = buildBusinessReport(store, records, "2026-04-01", "2026-04-30", "INR");
  assert.deepEqual(report.gstRates.map(rate => [rate.rate, rate.taxableValue, rate.outputGst]), [
    [5, 200, 10],
    [18, 100, 18],
  ]);
});

test("due adjustments are auditable journal movements, not cash or profit", () => {
  const records = [
    row(3, {
      type: "income", currency: "INR", amount: 100, amountType: "inclusive", gstApplicable: false,
      taxableValue: 100, gstAmount: 0, totalAmount: 100, initialPaid: 40,
      payments: [{ amount: 10, date: "2026-04-05", paymentMethod: "UPI", requestId: "payment-0003" }],
      dueAdjustments: [{ amount: 5, date: "2026-04-07", reason: "Corrected bill total", requestId: "adjust-0003" }],
      party: "Customer A", paymentMethod: "Cash", categoryId: 9,
    }, "2026-04-02", { categoryId: 9 }),
  ];
  const report = buildBusinessReport(store, records, "2026-04-01", "2026-04-30", "INR", new Map([[9, "Stock"]]));

  assert.equal(report.summary.income, 100);
  assert.equal(report.summary.profit, 100);
  assert.equal(report.summary.moneyIn, 50);
  assert.equal(report.summary.closingBalance, 1050);
  assert.equal(report.summary.receivable, 55);
  assert.deepEqual(report.transactions.filter(item => item.dueAdjustment).map(item => ({
    description: item.description, amountDue: item.amountDue, moneyIn: item.moneyIn, moneyOut: item.moneyOut,
  })), [{ description: "Corrected bill total", amountDue: 55, moneyIn: 0, moneyOut: 0 }]);
  assert.deepEqual(report.journal.filter(line => line.amountDue != null).map(line => line.amountDue), [60, 50, 55]);
  assert.equal(report.categories[0].categoryId, 9);
  assert.equal(report.categories[0].category, "Stock");

  const totals = report.journal.reduce((sum, line) => ({
    debit: sum.debit + line.debit,
    credit: sum.credit + line.credit,
  }), { debit: 0, credit: 0 });
  assert.equal(totals.debit, totals.credit);
});

test("due adjustments are applied only through their effective report date", () => {
  const entry = row(4, {
    type: "expense", currency: "INR", amount: 90, amountType: "inclusive", gstApplicable: false,
    taxableValue: 90, gstAmount: 0, totalAmount: 90, initialPaid: 20, payments: [],
    dueAdjustments: [{ amount: -10, date: "2026-04-20", reason: "Supplier credit", requestId: "adjust-0004" }],
    party: "Supplier A", paymentMethod: "Credit",
  }, "2026-04-02");
  assert.equal(buildBusinessReport(store, [entry], "2026-04-01", "2026-04-15", "INR").summary.payable, 70);
  assert.equal(buildBusinessReport(store, [entry], "2026-04-01", "2026-04-30", "INR").summary.payable, 60);
});

