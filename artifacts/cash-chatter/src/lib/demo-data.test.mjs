import assert from "node:assert/strict";
import test from "node:test";
import { calculateDemoTotals, createDemoEntries, parseDemoEntries } from "./demo-data.ts";

test("demo records and balances are independent sample data", () => {
  const entries = createDemoEntries("2026-12-03");
  assert.equal(entries.length, 4);
  assert.equal(entries[3].amountDue, 750);
  assert.deepEqual(calculateDemoTotals(entries), {
    income: 4880,
    cost: 920,
    profit: 3960,
    receivable: 750,
    payable: 0,
    closing: 8210,
  });
});

test("editable browser demo data can be restored and reset to sample entries", () => {
  const original = createDemoEntries("2026-12-03");
  const edited = [{ ...original[0], description: "Edited sample", amount: 3000 }];
  assert.equal(parseDemoEntries(JSON.stringify(edited), "2026-12-04")[0].description, "Edited sample");
  assert.equal(parseDemoEntries("invalid", "2026-12-04").length, 4);
  assert.equal(parseDemoEntries(null, "2026-12-04")[0].date, "2026-12-04");
});
