import test from "node:test";
import assert from "node:assert/strict";
import { upgradeLegacyPin } from "../src/lib/pinUpgrade.ts";

function fixture(options = {}) {
  const state = {
    user: { id: 12, pinHash: "old-hash", pinUpgradeRequired: true },
    failures: [],
    sessions: [],
    rateLimited: false,
    replacements: 0,
  };
  const dependencies = {
    mobile: "9876543210",
    oldPin: "1234",
    newPin: "654321",
    throttleKey: "throttle-key",
    findUser: async () => state.user,
    isRateLimited: async () => state.rateLimited,
    comparePin: async pin => pin === "1234",
    hashPin: async pin => `hash:${pin}`,
    replacePin: async (userId, oldHash, newHash) => {
      state.replacements += 1;
      if (!state.user?.pinUpgradeRequired || state.user.pinHash !== oldHash) return false;
      state.user = { ...state.user, pinHash: newHash, pinUpgradeRequired: false };
      return true;
    },
    recordFailedAuth: async (key, userId) => state.failures.push({ key, userId }),
    establishSession: async (userId, pinHash) => {
      if (options.sessionFails) throw new Error("session store unavailable");
      state.sessions.push({ userId, pinHash });
    },
  };
  return { state, dependencies };
}

test("legacy PIN upgrades once, establishes a session with the new hash, and cannot be reused", async () => {
  const { state, dependencies } = fixture();
  const first = await upgradeLegacyPin(dependencies);
  const second = await upgradeLegacyPin(dependencies);

  assert.deepEqual(first, { kind: "upgraded", userId: 12 });
  assert.deepEqual(second, { kind: "incorrect" });
  assert.equal(state.user.pinHash, "hash:654321");
  assert.equal(state.user.pinUpgradeRequired, false);
  assert.deepEqual(state.sessions, [{ userId: 12, pinHash: "hash:654321" }]);
  assert.equal(state.replacements, 1);
});

test("incorrect old PIN is rate counted without changing the account", async () => {
  const { state, dependencies } = fixture();
  dependencies.oldPin = "9999";
  const result = await upgradeLegacyPin(dependencies);

  assert.deepEqual(result, { kind: "incorrect" });
  assert.deepEqual(state.failures, [{ key: "throttle-key", userId: 12 }]);
  assert.equal(state.replacements, 0);
});

test("an active rate limit prevents checking or changing a PIN", async () => {
  const { state, dependencies } = fixture();
  state.rateLimited = true;
  const result = await upgradeLegacyPin(dependencies);

  assert.deepEqual(result, { kind: "limited" });
  assert.equal(state.replacements, 0);
  assert.equal(state.failures.length, 0);
});

test("an already-upgraded account cannot use the old PIN again", async () => {
  const { state, dependencies } = fixture();
  state.user.pinUpgradeRequired = false;
  const result = await upgradeLegacyPin(dependencies);

  assert.deepEqual(result, { kind: "incorrect" });
  assert.equal(state.replacements, 0);
});

test("a session failure reports that the PIN is saved and does not restore the old PIN", async () => {
  const { state, dependencies } = fixture({ sessionFails: true });
  const result = await upgradeLegacyPin(dependencies);

  assert.deepEqual(result, { kind: "session-failed" });
  assert.equal(state.user.pinHash, "hash:654321");
  assert.equal(state.user.pinUpgradeRequired, false);
});
