import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_PIN_LOCKOUT_MS,
  SHARED_AUTH_FAILURE_WINDOW_MS,
  effectiveAccountPinLockUntil,
  isCounterLimited,
} from "../src/lib/authRatePolicy.ts";

test("account PIN lockout is capped at two minutes, including older active locks", () => {
  const now = new Date("2026-10-19T05:30:00.000Z");
  const oldLock = new Date(now.getTime() + 15 * 60 * 1000);
  const capped = effectiveAccountPinLockUntil(oldLock, now);
  assert.equal(ACCOUNT_PIN_LOCKOUT_MS, 2 * 60 * 1000);
  assert.equal(capped?.getTime(), now.getTime() + ACCOUNT_PIN_LOCKOUT_MS);
  assert.equal(
    effectiveAccountPinLockUntil(new Date(now.getTime() + 60_000), now)?.getTime(),
    now.getTime() + 60_000,
  );
  assert.equal(effectiveAccountPinLockUntil(new Date(now.getTime() - 1), now), null);
});

test("the broader shared attempt limit also expires after two minutes", () => {
  const startedAt = new Date("2026-10-19T05:30:00.000Z");
  assert.equal(SHARED_AUTH_FAILURE_WINDOW_MS, 2 * 60 * 1000);
  assert.equal(isCounterLimited(10, startedAt, new Date(startedAt.getTime() + 119_999), 10), true);
  assert.equal(isCounterLimited(10, startedAt, new Date(startedAt.getTime() + 120_000), 10), false);
});
