import assert from "node:assert/strict";
import test from "node:test";
import {
  mapReceiptAmount,
  readReceiptDirection,
  receiptEntryType,
} from "./receipt-entry-mapping.ts";

test("recognizes common sales and received-payment wording as income", () => {
  assert.equal(readReceiptDirection("Sales receipt\nTotal ₹450"), "income");
  assert.equal(readReceiptDirection("Payment received\nAmount received ₹1,200"), "income");
});

test("does not guess income for ordinary purchase receipts", () => {
  assert.equal(readReceiptDirection("Purchase receipt\nGrand total ₹450"), undefined);
  assert.equal(readReceiptDirection("Grocery store\nTotal ₹450"), undefined);
});

test("maps income receipts to Income without adding Cost", () => {
  assert.deepEqual(mapReceiptAmount("income", 450), {
    isIncome: true,
    invest: 0,
    profit: 450,
  });
});

test("maps expenses and unknown receipt direction to Cost without adding Income", () => {
  assert.deepEqual(mapReceiptAmount("expense", 450), {
    isIncome: false,
    invest: 450,
    profit: 0,
  });
  assert.deepEqual(mapReceiptAmount(undefined, 450), {
    isIncome: false,
    invest: 450,
    profit: 0,
  });
});

test("uses a recognized direction and otherwise preserves the selected entry type", () => {
  assert.equal(receiptEntryType("income", "expense"), "income");
  assert.equal(receiptEntryType("expense", "income"), "expense");
  assert.equal(receiptEntryType(undefined, "income"), "income");
  assert.equal(receiptEntryType(undefined, "expense"), "expense");
});
