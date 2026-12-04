// Run: npx tsx src/lib/invoice-snapshot.check.ts
import assert from "node:assert/strict";
import type { Invoice } from "@workspace/api-client-react";
import { buildSavedInvoiceSnapshot, invoiceMatches, parseFullDateQuery, amountQuery } from "./invoice-snapshot.ts";

const inv = { id: 1, storeId: 1, entryId: 2, invoiceNumber: "INV-7", customerName: "Rahul", taxRate: 18, amount: 1000, entryDescription: "Sale", entryDate: "2024-05-12", voucherNumber: "V-9", paymentMethod: "Cash", storeName: "Main", storeAddress: null, storeContact: null, storeLogoPath: null, createdAt: "" } as Invoice;
assert.equal(parseFullDateQuery("12 May 2024"), "2024-05-12");
assert.equal(parseFullDateQuery("12/05/2024"), "2024-05-12");
assert.equal(parseFullDateQuery("31/02/2024"), null);
assert.equal(parseFullDateQuery("May 12, 2024"), "2024-05-12");
assert.equal(parseFullDateQuery("sep 12 2024"), "2024-09-12");
assert.equal(parseFullDateQuery("Foo 12, 2024"), null);
assert.equal(parseFullDateQuery("Feb 30, 2024"), null);
assert(invoiceMatches(inv, "May 12, 2024") && !invoiceMatches(inv, "May 13, 2024"));
assert(invoiceMatches(inv, "12 may 2024") && invoiceMatches(inv, "12/5/2024") && invoiceMatches(inv, "may 2024"));
assert(!invoiceMatches(inv, "13 May 2024") && !invoiceMatches(inv, "2024-05-1"  + "3"));
assert(invoiceMatches(inv, "₹1,180.00") && invoiceMatches(inv, "1000"));
assert(!invoiceMatches(inv, "customers 1000") && amountQuery("abc 12") === "");
const snap = buildSavedInvoiceSnapshot(inv);
assert.equal(snap.store.address, ""); assert.equal(snap.voucherNumber, "V-9");
assert.equal(snap.invest, undefined); assert.equal(snap.tax.amount, 180);
const logoSnapshot = buildSavedInvoiceSnapshot({ ...inv, storeLogoPath: "/objects/uploads/1/business-logo.png" });
assert.equal(logoSnapshot.store.logoUrl, "/api/storage/objects/uploads/1/business-logo.png");
console.log("invoice-snapshot checks passed");
