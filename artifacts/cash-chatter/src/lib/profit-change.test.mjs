import assert from "node:assert/strict";
import test from "node:test";
import { describeProfitChange } from "./profit-change.ts";

test("zero prior profit shows a rupee change and new activity", () => {
  assert.deepEqual(describeProfitChange({
    currentMonthProfit: 1200,
    previousMonthProfit: 0,
    changePercent: null,
    currentMonthEntryCount: 1,
    previousMonthEntryCount: 0,
  }), { value: "+₹1,200", detail: "New activity this month", tone: "positive" });
});

test("tiny prior profit shows a rupee difference instead of a percentage", () => {
  assert.deepEqual(describeProfitChange({
    currentMonthProfit: 1200,
    previousMonthProfit: 25,
    changePercent: null,
    currentMonthEntryCount: 1,
    previousMonthEntryCount: 1,
  }), { value: "+₹1,175", detail: "Rupee change from last month", tone: "positive" });
});

test("meaningful prior profit shows the precise percentage supplied by the API", () => {
  assert.deepEqual(describeProfitChange({
    currentMonthProfit: 250,
    previousMonthProfit: 200,
    changePercent: 25,
    currentMonthEntryCount: 1,
    previousMonthEntryCount: 1,
  }), { value: "+25.0%", detail: "vs. last month’s net profit", tone: "positive" });
});

test("zero-entry months are stated clearly and never get a fabricated percentage", () => {
  assert.deepEqual(describeProfitChange({
    currentMonthProfit: 0,
    previousMonthProfit: 0,
    changePercent: null,
    currentMonthEntryCount: 0,
    previousMonthEntryCount: 0,
  }), { value: "—", detail: "No entries this month or last month", tone: "neutral" });

  assert.deepEqual(describeProfitChange({
    currentMonthProfit: 0,
    previousMonthProfit: 200,
    changePercent: -100,
    currentMonthEntryCount: 0,
    previousMonthEntryCount: 1,
  }), { value: "-100.0%", detail: "No entries this month", tone: "negative" });
});
