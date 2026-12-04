import test from "node:test";
import assert from "node:assert/strict";
import { normalizeIndianMobile } from "./indian-mobile.ts";

test("keeps a standard ten-digit number", () => {
  assert.equal(normalizeIndianMobile("9876543210"), "9876543210");
});

test("accepts a pasted Indian country code", () => {
  assert.equal(normalizeIndianMobile("+91 98765-43210"), "9876543210");
});

test("accepts a domestic leading zero", () => {
  assert.equal(normalizeIndianMobile("09876543210"), "9876543210");
});

test("does not silently rewrite an invalid length", () => {
  assert.equal(normalizeIndianMobile("987654321"), "987654321");
});
