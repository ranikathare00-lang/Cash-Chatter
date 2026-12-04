import assert from "node:assert/strict";
import test from "node:test";
import { balanceSide, formatBalance, paginateRows } from "./document-output.ts";

test("formats balances as absolute amounts with a debit or credit side", () => {
  const money = amount => `₹${amount.toFixed(2)}`;
  assert.equal(formatBalance(12.5, money), "₹12.50 DR");
  assert.equal(formatBalance(-12.5, money), "₹12.50 CR");
  assert.equal(balanceSide(0), "DR");
});

test("splits long share tables into complete page-sized groups", () => {
  const rows = Array.from({ length: 23 }, (_, index) => index + 1);
  assert.deepEqual(paginateRows(rows, 10), [
    Array.from({ length: 10 }, (_, index) => index + 1),
    Array.from({ length: 10 }, (_, index) => index + 11),
    [21, 22, 23],
  ]);
  assert.deepEqual(paginateRows([], 10), [[]]);
});
