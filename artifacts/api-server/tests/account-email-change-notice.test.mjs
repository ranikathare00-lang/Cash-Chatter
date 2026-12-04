import test from "node:test";
import assert from "node:assert/strict";
import {
  AccountEmailChangeNoticeError,
  buildAccountEmailChangeNoticeRawEmail,
  sendAccountEmailChangeNotice,
} from "../src/lib/accountEmailChangeNotice.ts";

function decodeRaw(raw) {
  const base64 = raw.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(base64, "base64").toString("utf8");
}

function readAddressAndBody(raw) {
  const message = decodeRaw(raw);
  const [headers, encodedBody] = message.split(/\r?\n\r?\n/, 2);
  const bodyBase64 = encodedBody.replace(/\s/g, "");
  return {
    headers,
    body: Buffer.from(bodyBase64, "base64").toString("utf8"),
  };
}

test("account email notice targets the prior address and explains how to report an unauthorized change", async () => {
  const requests = [];
  await sendAccountEmailChangeNotice(
    "old@example.com",
    "new@example.com",
    async (path, options) => {
      requests.push({ path, options });
      if (path.endsWith("/profile")) {
        return Response.json({ emailAddress: "sender@example.com" });
      }
      assert.equal(path, "/gmail/v1/users/me/messages/send");
      return Response.json({ id: "gmail-message-123" });
    },
  );

  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.method, "GET");
  assert.equal(requests[1].options.method, "POST");
  const { headers, body } = readAddressAndBody(requests[1].options.body.raw);
  assert.match(headers, /To: old@example\.com/);
  assert.match(
    headers,
    /Subject: Security alert: Cash Chatter account email changed/,
  );
  assert.match(body, /new@example\.com/);
  assert.match(body, /change your PIN/);
  assert.doesNotMatch(body, /old@example\.com/);
});

test("ambiguous email sends are recovered by Message-ID without sending twice", async () => {
  const paths = [];
  let messageId;
  await sendAccountEmailChangeNotice(
    "old@example.com",
    "new@example.com",
    async (path, options) => {
      paths.push(path);
      if (path.endsWith("/profile")) {
        return Response.json({ emailAddress: "sender@example.com" });
      }
      if (path.endsWith("/send")) {
        const { headers } = readAddressAndBody(options.body.raw);
        messageId = headers.match(/^Message-ID: (.+)$/m)?.[1];
        return new Response("provider response lost", { status: 503 });
      }
      assert.match(path, /\/messages\?q=/);
      assert.ok(decodeURIComponent(path).includes(messageId.slice(1, -1)));
      return Response.json({ messages: [{ id: "gmail-message-123" }] });
    },
  );

  assert.equal(paths.filter((path) => path.endsWith("/send")).length, 1);
  assert.equal(paths.length, 3);
});

test("account email notice rejects unsafe addresses and malformed message IDs", () => {
  assert.throws(
    () =>
      buildAccountEmailChangeNoticeRawEmail(
        "sender@example.com",
        "old@example.com\r\nBcc: attacker@example.com",
        "new@example.com",
        "<account-email-change-1234@cashchatter.invalid>",
      ),
    AccountEmailChangeNoticeError,
  );
});
