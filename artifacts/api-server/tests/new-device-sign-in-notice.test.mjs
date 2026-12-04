import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNewDeviceSignInRawEmail,
  establishAuthenticatedSessionWithNotice,
  notifyNewDeviceSignIn,
  sendNewDeviceSignInNotice,
} from "../src/lib/newDeviceSignInNotice.ts";

function decodeRawEmail(raw) {
  return Buffer.from(raw, "base64url").toString("utf8");
}

function decodeBody(rawEmail) {
  const encodedBody = rawEmail.split("\r\n\r\n")[1].trim();
  return Buffer.from(encodedBody, "base64").toString("utf8");
}

test("new-device notice includes only the browser and device label", () => {
  const raw = buildNewDeviceSignInRawEmail(
    "sender@example.com",
    "verified@example.com",
    "Chrome on Android",
    "<new-device-sign-in-123e4567-e89b-12d3-a456-426614174000@cashchatter.invalid>",
  );
  const message = decodeRawEmail(raw);
  const body = decodeBody(message);

  assert.match(message, /To: verified@example\.com\r\n/);
  assert.match(message, /Subject: Security alert: new Cash Chatter sign-in\r\n/);
  assert.match(body, /Browser\/device: Chrome on Android/);
  assert.doesNotMatch(body, /session id|session identifier|IP address|remote address/i);
  assert.throws(() => buildNewDeviceSignInRawEmail(
    "sender@example.com",
    "verified@example.com",
    "Chrome on Android; session=secret",
    "<new-device-sign-in-123e4567-e89b-12d3-a456-426614174000@cashchatter.invalid>",
  ));
});

test("delivery sends one message to the verified account address", async () => {
  const requests = [];
  const proxy = async (path, options) => {
    requests.push({ path, options });
    if (path === "/gmail/v1/users/me/profile") {
      return Response.json({ emailAddress: "cashchatter@example.com" });
    }
    return Response.json({ id: "gmail-message-1" });
  };

  await sendNewDeviceSignInNotice("verified@example.com", "Firefox on macOS", proxy);

  assert.deepEqual(requests.map(({ path }) => path), [
    "/gmail/v1/users/me/profile",
    "/gmail/v1/users/me/messages/send",
  ]);
  const message = decodeRawEmail(requests[1].options.body.raw);
  assert.match(message, /To: verified@example\.com\r\n/);
  assert.match(decodeBody(message), /Browser\/device: Firefox on macOS/);
});

test("unverified accounts receive no notice and verified accounts receive one", async () => {
  let sendCount = 0;
  const dependencies = {
    findVerifiedEmail: async () => "verified@example.com",
    send: async (email, deviceName) => {
      assert.equal(email, "verified@example.com");
      assert.equal(deviceName, "Chrome on Windows");
      sendCount += 1;
    },
  };

  await notifyNewDeviceSignIn(7, "Chrome on Windows", dependencies);
  assert.equal(sendCount, 1);

  await notifyNewDeviceSignIn(8, "Chrome on Windows", {
    ...dependencies,
    findVerifiedEmail: async () => null,
  });
  assert.equal(sendCount, 1);
});

test("notice delivery happens only after the new session is saved", async () => {
  const events = [];
  const req = {
    session: {
      regenerate(callback) {
        events.push("regenerate");
        callback();
      },
      save(callback) {
        events.push("save");
        callback();
      },
      destroy(callback) {
        callback();
      },
    },
    get: () => "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0",
  };

  await establishAuthenticatedSessionWithNotice(req, 19, undefined, {
    findVerifiedEmail: async () => {
      events.push("find-email");
      return "verified@example.com";
    },
    send: async () => events.push("send-notice"),
  });

  assert.deepEqual(events, ["regenerate", "save", "find-email", "send-notice"]);
  assert.equal(req.session.deviceName, "Chrome on Windows");
});

test("email delivery failure does not reject sign-in notification handling", async () => {
  await assert.doesNotReject(notifyNewDeviceSignIn(7, "Chrome on Android", {
    findVerifiedEmail: async () => "verified@example.com",
    send: async () => {
      throw new Error("provider unavailable");
    },
  }));
});
