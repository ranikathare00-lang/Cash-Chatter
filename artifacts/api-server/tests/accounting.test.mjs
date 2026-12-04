import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateBalancePeriod,
  calculateCashFlowTotals,
  calculateClosingBalance,
  calculateProfitTrendSummary,
} from "../src/lib/accounting.ts";

const currentMonthStart = "2026-10-01";
const previousMonthEnd = "2026-09-30";

test("closing balance is opening balance plus money received minus Invest", () => {
  assert.equal(calculateClosingBalance(1000, 500, 125), 1375);
  assert.equal(calculateCashFlowTotals([{ invest: 125, profit: 500 }]).profit, 375);
});

test("period report balance carries prior movement across the boundary for multiple stores", () => {
  const startDate = "2026-04-01";
  const endDate = "2026-04-30";
  const entries = [
    { storeId: 1, date: "2026-03-31", invest: "0.10", profit: "1.25", total: "9.99" },
    { storeId: 2, date: "2026-03-15", invest: "2.20", profit: "0.05", total: "8.88" },
    { storeId: 1, date: startDate, invest: "0.10", profit: "1.10", total: "40.00" },
    { storeId: 2, date: endDate, invest: "0.25", profit: "0.05", total: "0.01" },
    { storeId: 1, date: "2026-05-01", invest: "0.00", profit: "500.00", total: "500.00" },
  ];
  const previous = entries.filter(entry => entry.date < startDate);
  const period = entries.filter(entry => entry.date >= startDate && entry.date <= endDate);

  const result = calculateBalancePeriod(
    ["100.10", "0.20"],
    previous,
    period,
  );

  assert.equal(result.openingBalance, 99.3);
  assert.equal(result.periodTotals.invest, 0.35);
  assert.equal(result.periodTotals.revenue, 1.15);
  assert.equal(result.closingBalance, 100.1);
  assert.equal(result.periodTotals.total, 40.01);
  assert.notEqual(result.periodTotals.total, result.periodTotals.profit);
});

test("daily summary balance uses only that store's earlier and same-day cents", () => {
  const storeId = 7;
  const date = "2026-04-01";
  const entries = [
    { storeId, date: "2026-03-31", invest: "0.10", profit: "0.30", total: "0.40" },
    { storeId, date: "2026-04-01", invest: "0.03", profit: "0.10", total: "7.77" },
    { storeId, date: "2026-04-01", invest: "0.02", profit: "0.20", total: "8.88" },
    { storeId, date: "2026-04-02", invest: "0.00", profit: "100.00", total: "100.00" },
    { storeId: 8, date: "2026-03-31", invest: "50.00", profit: "0.00", total: "50.00" },
  ];
  const storeEntries = entries.filter(entry => entry.storeId === storeId);
  const previous = storeEntries.filter(entry => entry.date < date);
  const daily = storeEntries.filter(entry => entry.date === date);

  const result = calculateBalancePeriod("10.00", previous, daily);

  assert.equal(result.openingBalance, 10.2);
  assert.equal(result.periodTotals.invest, 0.05);
  assert.equal(result.periodTotals.revenue, 0.3);
  assert.equal(result.closingBalance, 10.45);
  assert.equal(result.periodTotals.total, 16.65);
});

test("zero prior profit uses a rupee difference, not a percentage", () => {
  const result = calculateProfitTrendSummary([
    { date: "2026-10-04", invest: 0, profit: 1200 },
  ], currentMonthStart, previousMonthEnd);

  assert.equal(result.currentMonthProfit, 1200);
  assert.equal(result.previousMonthProfit, 0);
  assert.equal(result.changePercent, null);
  assert.equal(result.currentMonthEntryCount, 1);
  assert.equal(result.previousMonthEntryCount, 0);
});

test("a tiny prior value uses a rupee difference, not an inflated percentage", () => {
  const result = calculateProfitTrendSummary([
    { date: "2026-09-05", invest: 0, profit: 25 },
    { date: "2026-10-05", invest: 0, profit: 1200 },
  ], currentMonthStart, previousMonthEnd);

  assert.equal(result.changePercent, null);
  assert.equal(result.currentMonthProfit - result.previousMonthProfit, 1175);
});

test("a meaningful prior value uses the requested percentage formula", () => {
  const result = calculateProfitTrendSummary([
    { date: "2026-09-05", invest: 0, profit: 200 },
    { date: "2026-10-05", invest: 0, profit: 250 },
  ], currentMonthStart, previousMonthEnd);

  assert.equal(result.changePercent, 25);
});

test("a month with no entries has zero profit and no fabricated percentage", () => {
  const result = calculateProfitTrendSummary([], currentMonthStart, previousMonthEnd);

  assert.equal(result.currentMonthProfit, 0);
  assert.equal(result.previousMonthProfit, 0);
  assert.equal(result.changePercent, null);
  assert.equal(result.currentMonthEntryCount, 0);
  assert.equal(result.previousMonthEntryCount, 0);
});

test("a zero-entry current month falls by 100 percent from a meaningful prior month", () => {
  const result = calculateProfitTrendSummary([
    { date: "2026-09-05", invest: 0, profit: 200 },
  ], currentMonthStart, previousMonthEnd);

  assert.equal(result.currentMonthEntryCount, 0);
  assert.equal(result.previousMonthEntryCount, 1);
  assert.equal(result.changePercent, -100);
});
