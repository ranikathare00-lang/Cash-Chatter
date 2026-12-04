import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPinResetNoticeRawEmail,
  notifyPinReset,
  sendPinResetNotice,
} from "../src/lib/pinRecoveryEmail.ts";

function decodeRawEmail(raw) {
  return Buffer.from(raw, "base64url").toString("utf8");
}

function decodeBody(rawEmail) {
  const encodedBody = rawEmail.split("\r\n\r\n")[1].trim();
  return Buffer.from(encodedBody, "base64").toString("utf8");
}

test("PIN reset notice gives a clear security response without secrets", () => {
  const message = decodeRawEmail(buildPinResetNoticeRawEmail(
    "sender@example.com",
    "customer@example.com",
    "<pin-reset-notice-123e4567-e89b-12d3-a456-426614174000@cashchatter.invalid>",
  ));
  const body = decodeBody(message);

  assert.match(message, /To: customer@example\.com\r\n/);
  assert.match(message, /Subject: Security alert: Cash Chatter PIN reset\r\n/);
  assert.match(body, /PIN for your Cash Chatter account was reset/);
  assert.match(body, /If you did not request this reset/);
  assert.match(body, /contact support\.cashchatter@gmail\.com immediately/);
  assert.doesNotMatch(body, /\b\d{6}\b|recovery code|verification code/i);
  assert.throws(() => buildPinResetNoticeRawEmail(
    "sender@example.com\r\nBcc: attacker@example.com",
    "customer@example.com",
    "<pin-reset-notice-123e4567-e89b-12d3-a456-426614174000@cashchatter.invalid>",
  ));
});

test("PIN reset notice delivery sends one message to the account email", async () => {
  const requests = [];
  const proxy = async (path, options) => {
    requests.push({ path, options });
    if (path === "/gmail/v1/users/me/profile") {
      return Response.json({ emailAddress: "sender@example.com" });
    }
    return Response.json({ id: "gmail-message-1" });
  };

  await sendPinResetNotice("customer@example.com", proxy);

  assert.deepEqual(requests.map(({ path }) => path), [
    "/gmail/v1/users/me/profile",
    "/gmail/v1/users/me/messages/send",
  ]);
  assert.match(decodeRawEmail(requests[1].options.body.raw), /To: customer@example\.com\r\n/);
});

test("best-effort notification skips missing addresses and absorbs delivery failures", async () => {
  let calls = 0;
  const originalError = console.error;
  console.error = () => {};
  try {
    await notifyPinReset(null, async () => { calls += 1; });
    await notifyPinReset("customer@example.com", async () => {
      calls += 1;
      throw new Error("provider unavailable");
    });
  } finally {
    console.error = originalError;
  }
  assert.equal(calls, 1);
});
