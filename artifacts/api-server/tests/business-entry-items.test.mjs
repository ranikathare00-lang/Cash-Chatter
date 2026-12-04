import assert from "node:assert/strict";
import test from "node:test";
import { normalizeBusinessEntryItems } from "../src/lib/businessEntryItems.ts";

test("calculates GST-inclusive receipt lines without changing their printed total", () => {
  const result = normalizeBusinessEntryItems([
    { description: "Rice", quantity: 2, unitPrice: 105, gstRate: 5 },
  ], "inclusive", false);
  assert.equal(result.totalAmount, 210);
  assert.equal(result.taxableValue, 200);
  assert.equal(result.gstAmount, 10);
  assert.equal(result.cgst, 5);
  assert.equal(result.sgst, 5);
  assert.equal(result.items[0].lineTotal, 210);
});

test("calculates mixed GST rates from exclusive item prices", () => {
  const result = normalizeBusinessEntryItems([
    { description: "Tea", quantity: 2, unitPrice: 100, gstRate: 5 },
    { description: "Packaged snack", quantity: 1, unitPrice: 100, gstRate: 18 },
  ], "exclusive", true);
  assert.equal(result.taxableValue, 300);
  assert.equal(result.gstAmount, 28);
  assert.equal(result.igst, 28);
  assert.equal(result.totalAmount, 328);
  assert.equal(result.items[1].lineTotal, 118);
});

test("rejects incomplete item data and never trusts an invalid GST rate", () => {
  assert.throws(() => normalizeBusinessEntryItems([], "inclusive", false), /between one and 100/);
  assert.throws(() => normalizeBusinessEntryItems([
    { description: "Rice", quantity: 1, unitPrice: 100, gstRate: 150 },
  ], "inclusive", false), /outside the supported range/);
});
