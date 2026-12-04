import test from "node:test";
import assert from "node:assert/strict";
import {
  digestEmailChangeCode,
  generateEmailChangeCode,
} from "../src/lib/accountEmailChangeCrypto.ts";

test("email-change codes are six digits and their digest is bound to account and address", () => {
  const code = generateEmailChangeCode();
  assert.match(code, /^\d{6}$/);

  const digest = digestEmailChangeCode(
    "test-session-secret",
    42,
    "new@example.com",
    code,
  );
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(
    digestEmailChangeCode("test-session-secret", 42, "new@example.com", code),
    digest,
  );
  assert.notEqual(
    digestEmailChangeCode("test-session-secret", 43, "new@example.com", code),
    digest,
  );
  assert.notEqual(
    digestEmailChangeCode("test-session-secret", 42, "other@example.com", code),
    digest,
  );
  assert.notEqual(
    digestEmailChangeCode("different-secret", 42, "new@example.com", code),
    digest,
  );
});
