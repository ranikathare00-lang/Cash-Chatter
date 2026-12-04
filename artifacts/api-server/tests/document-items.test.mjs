import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateInvoiceDocumentAmounts,
  normalizeDocumentItems,
  DocumentItemsError,
} from "../src/lib/documentItems.ts";
import {
  documentLineItemInputs,
  documentLineItemsMatch,
  documentSubtotalCents,
  makeDocumentLineItem,
} from "../../cash-chatter/src/lib/document-items.ts";

test("server item totals use the same per-line rounding as the browser", () => {
  const drafts = [
    makeDocumentLineItem("Tea", "12.50"),
    { description: "Snacks", quantity: "2", unitPrice: "8.75" },
  ];
  const inputs = documentLineItemInputs(drafts);
  assert.ok(inputs);
  const server = normalizeDocumentItems(inputs, 30);
  assert.deepEqual(server.items, [
    { description: "Tea", quantity: 1, unitPrice: 12.5, lineTotal: 12.5 },
    { description: "Snacks", quantity: 2, unitPrice: 8.75, lineTotal: 17.5 },
  ]);
  assert.equal(server.subtotalCents, documentSubtotalCents(drafts));
  assert.equal(documentLineItemsMatch(drafts, 30), true);
});

test("fractional quantities round line totals to paisa consistently", () => {
  const drafts = [{ description: "Rice", quantity: "1.25", unitPrice: "40.01" }];
  const inputs = documentLineItemInputs(drafts);
  assert.ok(inputs);
  const server = normalizeDocumentItems(inputs);
  assert.equal(server.items[0].lineTotal, 50.01);
});

test("server rejects document rows that do not equal the linked entry", () => {
  assert.throws(
    () => normalizeDocumentItems([{ description: "Tea", quantity: 1, unitPrice: 10 }], 12),
    DocumentItemsError,
  );
});

test("server rejects empty descriptions and quantities with excess precision", () => {
  assert.throws(
    () => normalizeDocumentItems([{ description: " ", quantity: 1, unitPrice: 10 }]),
    DocumentItemsError,
  );
  assert.throws(
    () => normalizeDocumentItems([{ description: "Tea", quantity: 1.0001, unitPrice: 10 }]),
    DocumentItemsError,
  );
});

test("invoice totals snapshot tax, paid amount and due without adding ledger entries", () => {
  assert.deepEqual(calculateInvoiceDocumentAmounts(100, 18, 100), {
    taxAmount: 18,
    totalAmount: 118,
    amountPaid: 100,
    amountDue: 18,
  });
  assert.deepEqual(calculateInvoiceDocumentAmounts(100, 18, 130), {
    taxAmount: 18,
    totalAmount: 118,
    amountPaid: 118,
    amountDue: 0,
  });
});

test("invoice tax rounds to the nearest paisa", () => {
  assert.deepEqual(calculateInvoiceDocumentAmounts(0.05, 10, 0), {
    taxAmount: 0.01,
    totalAmount: 0.06,
    amountPaid: 0,
    amountDue: 0.06,
  });
});
