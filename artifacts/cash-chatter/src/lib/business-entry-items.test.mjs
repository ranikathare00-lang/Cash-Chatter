import assert from "node:assert/strict";
import test from "node:test";
import { calculateBusinessEntryItems, makeBusinessEntryItem } from "./business-entry-items.ts";

test("itemized entries calculate a GST-inclusive total without tax double-counting", () => {
  const result = calculateBusinessEntryItems([
    { description: "Rice", quantity: "2", unitPrice: "105.00", gstRate: "5" },
    { description: "Tea", quantity: "1", unitPrice: "118", gstRate: "18" },
  ], "inclusive");
  assert.equal(result?.total, 328);
  assert.deepEqual(result?.inputs.map(item => item.gstRate), [5, 18]);
});

test("itemized entries calculate GST on top when rates are exclusive", () => {
  const result = calculateBusinessEntryItems([
    { description: "Tea", quantity: "2", unitPrice: "100", gstRate: "5" },
    { description: "Snack", quantity: "1", unitPrice: "100", gstRate: "18" },
  ], "exclusive");
  assert.equal(result?.total, 328);
});

test("incomplete rows are not saved and new row defaults are usable", () => {
  assert.equal(calculateBusinessEntryItems([makeBusinessEntryItem(), makeBusinessEntryItem()], "inclusive"), null);
  assert.deepEqual(makeBusinessEntryItem(), { description: "", quantity: "1", unitPrice: "", gstRate: "0" });
});
