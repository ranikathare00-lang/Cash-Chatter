import test from "node:test";
import assert from "node:assert/strict";
import { csvCell } from "../src/lib/csv.ts";
import { isMonthlyExpenseDue } from "../src/lib/reminderDates.ts";
import { normalizeLegacyPrivateObjectPath } from "../src/lib/objectPaths.ts";
import {
  buildLedgerLines,
  calculateCashFlowTotals,
  calculateGst,
  financialYearRange,
  financialYearStartYear,
  indiaLocalDateRangeUtc,
  makeImportedAuditBaseline,
  maxVoucherSequence,
  voucherNumber,
} from "../src/lib/accounting.ts";
import {
  isCounterLimited,
  makeAuthThrottleKey,
  SHARED_AUTH_FAILURE_WINDOW_MS,
} from "../src/lib/authRatePolicy.ts";
import { ListEntriesResponseItem } from "../../../lib/api-zod/src/generated/api.ts";
import { matchesEntrySearch } from "../src/lib/entrySearch.ts";
import { deleteEntryWithAudit } from "../src/lib/entryDeletion.ts";
import {
  classifyPinRecoveryAttempt,
  digestPinRecoveryCode,
  generatePinRecoveryCode,
  matchesPinRecoveryDigest,
  pinRecoverySendDecision,
  PIN_RECOVERY_CODE_ATTEMPT_LIMIT,
  PIN_RECOVERY_CODE_SEND_COOLDOWN_MS,
  PIN_RECOVERY_CODE_SEND_LIMIT,
  PIN_RECOVERY_CODE_SEND_WINDOW_MS,
} from "../src/lib/pinRecoveryPolicy.ts";
import { buildPinRecoveryRawEmail } from "../src/lib/pinRecoveryEmail.ts";

test("CSV cells neutralize formula operators after leading whitespace/control chars", () => {
  for (const value of ["=SUM(A1:A2)", "  +cmd", "\t-1+2", "\u0001@SUM(1,2)"]) {
    assert.ok(csvCell(value).startsWith(`"'${value.replaceAll('"', '""')}"`));
  }
  assert.equal(csvCell('normal "label"'), '"normal ""label"""');
  assert.equal(csvCell(-12), '"-12"');
});

test("monthly recurring expenses are due once on the clamped calendar day", () => {
  assert.equal(isMonthlyExpenseDue(31, 2025, 2, 28), true);
  assert.equal(isMonthlyExpenseDue(31, 2025, 2, 27), false);
  assert.equal(isMonthlyExpenseDue(31, 2024, 2, 29), true);
  assert.equal(isMonthlyExpenseDue(15, 2025, 4, 14), false);
  assert.equal(isMonthlyExpenseDue(15, 2025, 4, 15), true);
});

test("legacy private-object URLs normalize to canonical object paths", () => {
  assert.equal(
    normalizeLegacyPrivateObjectPath("/api/storage/objects/uploads/17/receipt-id"),
    "/objects/uploads/17/receipt-id",
  );
  assert.equal(
    normalizeLegacyPrivateObjectPath("/objects/uploads/17/receipt-id"),
    "/objects/uploads/17/receipt-id",
  );
});

test("financial years run April through March and voucher IDs are calendar-year scoped", () => {
  assert.deepEqual(financialYearRange(2025), {
    startDate: "2025-04-01",
    endDate: "2026-03-31",
    label: "FY 2025-26",
  });
  assert.equal(financialYearStartYear("2026-03-31"), 2025);
  assert.equal(financialYearStartYear("2026-04-01"), 2026);
  assert.equal(voucherNumber(2026, 1), "VCH-2026-0001");
});

test("deleted vouchers remain consumed through immutable audit and invoice snapshots", () => {
  const liveVouchersAfterDelete = ["VCH-2026-0001"];
  const auditVouchers = ["VCH-2026-0001", "VCH-2026-0002"];
  const invoiceSnapshotVouchers = ["VCH-2026-0002"];
  const highest = maxVoucherSequence(2026, [
    ...liveVouchersAfterDelete, ...auditVouchers, ...invoiceSnapshotVouchers,
  ]);
  assert.equal(highest, 2);
  assert.equal(voucherNumber(2026, highest + 1), "VCH-2026-0003");
});

test("entry search recognizes ISO, friendly, and Indian calendar date queries", () => {
  const entry = {
    description: "Market purchase", date: "2026-06-02",
    invest: "300.25", profit: "900.25", total: "1200.50",
  };
  for (const query of ["2026-06-02", "02 Jun 2026", "2 Jun 2026", "02/06/2026", "2/6/2026"]) {
    assert.equal(matchesEntrySearch(entry, "Main Store", "Stock", query), true, query);
  }
  assert.equal(matchesEntrySearch(entry, "Main Store", "Stock", "31/02/2026"), false);

  for (const date of ["2026-06-12", "2026-06-22"]) {
    const neighboringDay = { ...entry, date };
    for (const query of ["2 Jun 2026", "02/06/2026", "2026-06-02"]) {
      assert.equal(matchesEntrySearch(neighboringDay, "Main Store", "Stock", query), false, `${date} vs ${query}`);
    }
  }
});

test("entry amount search matches exact Invest, Profit, and legacy Total amounts", () => {
  const entry = {
    description: "Stock purchase", date: "2026-06-02",
    invest: "300.25", profit: "900.25", total: "1200.50",
  };
  for (const query of ["300.25", "900.25", "1200.50", "1,200.50", "₹1,200.50", "Rs. 1,200.50"]) {
    assert.equal(matchesEntrySearch(entry, "Main Store", "Stock", query), true, query);
  }
  assert.equal(matchesEntrySearch(entry, "Main Store", "Stock", "1200.51"), false);
  assert.equal(matchesEntrySearch(entry, "Main Store", "Stock", "1200"), false);
});

test("entry search preserves case-insensitive literal text matching", () => {
  const entry = {
    description: "Cash% Sale", date: "2026-06-02",
    invest: "10.00", profit: "2.00", total: "12.00",
  };
  assert.equal(matchesEntrySearch(entry, "MAIN STORE", "Stock", "cash%"), true);
  assert.equal(matchesEntrySearch(entry, "Main Store", "stock", "STOCK"), true);
  assert.equal(matchesEntrySearch(entry, "Main Store", "Stock", "cashxx"), false);
});

test("entry deletion requires the owned-store lock and retains an audit snapshot after persistence", async () => {
  const entry = { id: 7, storeId: 12, description: "Private", invest: "25.00" };
  const otherUsersEntry = { id: 8, storeId: 99, description: "Other owner's data", invest: "40.00" };
  const rows = [entry, otherUsersEntry];
  const audit = [];
  const invoiceSnapshots = [{ entryId: entry.id, amount: "30.00", entryDescription: entry.description }];
  let freshEntryLoaded = false;

  const unauthorizedDelete = await deleteEntryWithAudit({
    lockOwnedStore: async () => false,
    loadFreshEntry: async () => {
      freshEntryLoaded = true;
      return rows.find(row => row.id === entry.id) ?? null;
    },
    deleteEntry: async fresh => {
      const index = rows.findIndex(row => row.id === fresh.id);
      if (index < 0) return false;
      rows.splice(index, 1);
      return true;
    },
    writeAudit: async fresh => { audit.push({ entryId: fresh.id, oldValues: { ...fresh } }); },
  });
  assert.equal(unauthorizedDelete, false);
  assert.equal(freshEntryLoaded, false);
  assert.equal(rows.includes(entry), true);
  assert.deepEqual(audit, []);

  const deleted = await deleteEntryWithAudit({
    lockOwnedStore: async () => true,
    loadFreshEntry: async () => rows.find(row => row.id === entry.id) ?? null,
    deleteEntry: async fresh => {
      const index = rows.findIndex(row => row.id === fresh.id);
      if (index < 0) return false;
      rows.splice(index, 1);
      return true;
    },
    writeAudit: async fresh => { audit.push({ entryId: fresh.id, oldValues: { ...fresh } }); },
  });
  assert.equal(deleted, true);
  assert.equal(rows.some(row => row.id === entry.id), false);
  assert.equal(rows.includes(otherUsersEntry), true);
  assert.deepEqual(audit, [{ entryId: entry.id, oldValues: entry }]);
  assert.deepEqual(invoiceSnapshots, [{ entryId: entry.id, amount: "30.00", entryDescription: "Private" }]);
});

test("entry deletion does not report success or create audit if no row was deleted", async () => {
  const audit = [];
  const deleted = await deleteEntryWithAudit({
    lockOwnedStore: async () => true,
    loadFreshEntry: async () => ({ id: 7 }),
    deleteEntry: async () => false,
    writeAudit: async entry => { audit.push(entry); },
  });
  assert.equal(deleted, false);
  assert.deepEqual(audit, []);
});

test("cash ledger lines remain balanced and running balance uses Profit minus Invest", () => {
  const entries = [
    {
      id: 1, storeId: 7, date: "2026-04-01", description: "Sale", voucherNumber: "VCH-2026-0001",
      paymentMethod: "UPI", categoryName: null, invest: 20.1, profit: 100,
    },
    {
      id: 2, storeId: 7, date: "2026-04-02", description: "Stock", voucherNumber: "VCH-2026-0002",
      paymentMethod: "Cash", categoryName: "Stock", invest: 10, profit: 0,
    },
  ];
  const lines = buildLedgerLines(entries, 50);
  assert.equal(lines.reduce((sum, line) => sum + line.debit, 0), lines.reduce((sum, line) => sum + line.credit, 0));
  assert.equal(lines.at(-1).balance, 119.9);
  assert.equal(lines.at(-1).balance, 50 + 100 - 20.1 - 10);
});

test("period profit, closing balance, and historical Total follow the selected cash-flow model", () => {
  const totals = calculateCashFlowTotals([
    { invest: "20.10", profit: "100.00", total: "120.10" },
    { invest: "10.00", profit: "0.00", total: "10.00" },
  ]);
  assert.deepEqual(totals, { invest: 30.1, revenue: 100, profit: 69.9, total: 130.1 });
  assert.equal(Math.round((50 + totals.profit) * 100) / 100, 119.9);
});

test("legacy signed amounts remain valid and reverse the corresponding journal accounts", () => {
  const legacyEntry = {
    id: 9, storeId: 7, date: "2020-01-01", description: "Legacy correction",
    voucherNumber: "VCH-2020-0001", paymentMethod: "Cash", categoryName: "Other",
    invest: -50, profit: -20,
  };
  const lines = buildLedgerLines([legacyEntry], 100);
  assert.equal(lines.reduce((sum, line) => sum + line.debit, 0), 70);
  assert.equal(lines.reduce((sum, line) => sum + line.credit, 0), 70);
  assert.equal(lines.at(-1).balance, 130);
  const parsedHistoricalEntry = ListEntriesResponseItem.safeParse({
    ...legacyEntry, total: -70, taxPaid: null, categoryId: null, imageUrl: null,
    createdAt: "2020-01-01T00:00:00.000Z", updatedAt: "2020-01-01T00:00:00.000Z",
  });
  assert.equal(parsedHistoricalEntry.success, true);
});

test("GST is rounded to cents from invoice tax rates, without inferring entry tax", () => {
  assert.equal(calculateGst(1000, 18), 180);
  assert.equal(calculateGst(99.99, 5), 5);
  assert.equal(calculateGst(0, 18), 0);
});

test("invoice GST date bounds use Asia/Kolkata across month boundaries", () => {
  const april = indiaLocalDateRangeUtc("2026-04-01", "2026-04-30");
  assert.equal(april.start.toISOString(), "2026-03-31T18:30:00.000Z");
  assert.equal(april.endExclusive.toISOString(), "2026-04-30T18:30:00.000Z");
  assert.ok(new Date("2026-03-31T18:30:00.000Z") >= april.start);
  assert.ok(new Date("2026-04-30T18:29:59.999Z") < april.endExclusive);
  assert.ok(!(new Date("2026-04-30T18:30:00.000Z") < april.endExclusive));
});

test("legacy audit baseline captures image URL without any credential fields", () => {
  const baseline = makeImportedAuditBaseline({
    description: "Legacy", invest: "-5", profit: "2", total: "-3", paymentMethod: "Cash",
    date: "2020-01-01", categoryId: null, taxPaid: null, imageUrl: "/objects/uploads/4/receipt",
    voucherNumber: "VCH-2020-0001",
  });
  assert.equal(baseline.baseline, true);
  assert.equal(baseline.imageUrl, "/objects/uploads/4/receipt");
  assert.equal("pin" in baseline, false);
  assert.equal("pinHash" in baseline, false);
});

test("PIN throttle keys are shared-secret keyed and failures expire with the shared window", () => {
  const key = makeAuthThrottleKey("stable-shared-secret", "203.0.113.7", "1234567890");
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.ok(!key.includes("203.0.113.7") && !key.includes("1234567890"));
  assert.notEqual(key, makeAuthThrottleKey("stable-shared-secret", "203.0.113.8", "1234567890"));
  const started = new Date("2026-01-01T00:00:00.000Z");
  assert.equal(
    isCounterLimited(10, started, new Date(started.getTime() + SHARED_AUTH_FAILURE_WINDOW_MS - 1), 10),
    true,
  );
  assert.equal(
    isCounterLimited(10, started, new Date(started.getTime() + SHARED_AUTH_FAILURE_WINDOW_MS), 10),
    false,
  );
  assert.equal(
    isCounterLimited(9, started, new Date(started.getTime() + SHARED_AUTH_FAILURE_WINDOW_MS - 1), 10),
    false,
  );
});

test("PIN recovery codes are six digits and their digests bind the existing account and verified email", () => {
  const code = generatePinRecoveryCode();
  assert.match(code, /^\d{6}$/);
  const digest = digestPinRecoveryCode(
    "pin-recovery-test-secret", 41, "9876543210", "owner@example.test", code,
  );
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(matchesPinRecoveryDigest(
    digest,
    digestPinRecoveryCode("pin-recovery-test-secret", 41, "9876543210", "owner@example.test", code),
  ), true);
  for (const [userId, mobile, email] of [
    [42, "9876543210", "owner@example.test"],
    [41, "9876543211", "owner@example.test"],
    [41, "9876543210", "other@example.test"],
  ]) {
    assert.equal(matchesPinRecoveryDigest(
      digest,
      digestPinRecoveryCode("pin-recovery-test-secret", userId, mobile, email, code),
    ), false);
  }
});

test("PIN recovery email codes expire, throttle guesses, and preserve send cooldowns and hourly caps", () => {
  const now = new Date("2026-10-19T12:00:00.000Z");
  const expiresAt = new Date(now.getTime() + 60_000);
  assert.equal(classifyPinRecoveryAttempt(expiresAt, 0, true, now), "valid");
  assert.equal(classifyPinRecoveryAttempt(expiresAt, PIN_RECOVERY_CODE_ATTEMPT_LIMIT, true, now), "throttled");
  assert.equal(classifyPinRecoveryAttempt(expiresAt, PIN_RECOVERY_CODE_ATTEMPT_LIMIT - 1, false, now), "throttled");
  assert.equal(classifyPinRecoveryAttempt(now, 0, true, now), "expired");

  const started = new Date(now.getTime() - 2 * PIN_RECOVERY_CODE_SEND_COOLDOWN_MS);
  assert.equal(pinRecoverySendDecision(1, started, started, now), "allowed");
  assert.equal(pinRecoverySendDecision(
    1, now, new Date(now.getTime() - PIN_RECOVERY_CODE_SEND_COOLDOWN_MS + 1), now,
  ), "cooldown");
  assert.equal(pinRecoverySendDecision(
    PIN_RECOVERY_CODE_SEND_LIMIT, started, started, now,
  ), "limit");
  assert.equal(pinRecoverySendDecision(
    PIN_RECOVERY_CODE_SEND_LIMIT,
    new Date(now.getTime() - PIN_RECOVERY_CODE_SEND_WINDOW_MS),
    new Date(now.getTime() - PIN_RECOVERY_CODE_SEND_COOLDOWN_MS - 1),
    now,
  ), "allowed");
});

test("PIN recovery email builder rejects unsafe recipients and includes a time-limited code", () => {
  assert.throws(() => buildPinRecoveryRawEmail(
    "sender@example.test", "attacker@example.test\r\nBcc: stranger@example.test",
    "123456", "<pin-recovery-test-id@cashchatter.invalid>",
  ));
  const raw = buildPinRecoveryRawEmail(
    "sender@example.test", "owner@example.test", "123456",
    "<pin-recovery-a1b2c3@cashchatter.invalid>",
  );
  const decoded = Buffer.from(raw.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString("utf8");
  const encodedBody = decoded.split("\r\n\r\n", 2)[1].trim().replaceAll("\r\n", "");
  const body = Buffer.from(encodedBody, "base64").toString("utf8");
  assert.ok(decoded.includes("Reset your Cash Chatter PIN"));
  assert.ok(body.includes("123456"));
  assert.ok(body.includes("expires in 10 minutes"));
});