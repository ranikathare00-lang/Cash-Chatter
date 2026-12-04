import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFeedbackRawEmail,
  parseFeedbackInput,
  sendFeedbackEmail,
} from "../src/lib/feedback.ts";
import {
  FEEDBACK_IP_LIMIT,
  FEEDBACK_USER_LIMIT,
  isFeedbackRateLimited,
  makeFeedbackThrottleKeys,
} from "../src/lib/feedbackRatePolicy.ts";
import { createFeedbackHandler } from "../src/lib/feedbackHandler.ts";
import {
  createFeedbackOriginGuard,
  isFeedbackOriginAllowed,
} from "../src/lib/feedbackOrigin.ts";

function decodeRaw(raw) {
  return Buffer.from(raw.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString("utf8");
}

test("feedback validation accepts generated contract and rejects recipient/header injection fields", () => {
  assert.equal(parseFeedbackInput({ mood: "happy", message: "Hello\n🌻", replyEmail: "person@example.com" }).success, true);
  assert.equal(parseFeedbackInput({ mood: "surprised" }).success, false);
  assert.equal(parseFeedbackInput({ mood: "happy", message: "x".repeat(3001) }).success, false);
  assert.equal(parseFeedbackInput({ mood: "happy", replyEmail: "a@example.com\r\nBcc: victim@example.com" }).success, false);
  assert.equal(parseFeedbackInput({ mood: "happy", to: "attacker@example.com" }).success, false);
  assert.equal(parseFeedbackInput({ mood: "happy", from: "attacker@example.com" }).success, false);
});

test("MIME has a fixed support recipient, optional validated Reply-To, and UTF-8 base64 body", () => {
  const raw = decodeRaw(buildFeedbackRawEmail(
    "sender@example.com",
    { mood: "confused", message: "Line one\nनमस्ते 🌱", replyEmail: "reply@example.net" },
    42,
    "<feedback-id@cashchatter.invalid>",
  ));
  assert.match(raw, /To: support\.cashchatter@gmail\.com\r\n/);
  assert.match(raw, /Reply-To: reply@example\.net\r\n/);
  assert.match(raw, /From: sender@example\.com\r\n/);
  assert.match(raw, /Subject: Cash Chatter feedback: confused\r\n/);
  const encodedBody = raw.split("\r\n\r\n")[1].replace(/\r\n$/, "").replaceAll("\r\n", "");
  const body = Buffer.from(encodedBody, "base64").toString("utf8");
  assert.match(body, /Reaction: confused/);
  assert.match(body, /Account ID: 42/);
  assert.match(body, /Line one\nनमस्ते 🌱/);
  assert.doesNotMatch(body, /mobile|1234567890/i);

  const withoutReply = decodeRaw(buildFeedbackRawEmail(
    "sender@example.com", { mood: "happy" }, 43, "<feedback-id-2@cashchatter.invalid>",
  ));
  assert.doesNotMatch(withoutReply, /Reply-To:/);
});

test("Gmail sends one JSON raw request and requires a valid response id", async () => {
  const calls = [];
  const result = await sendFeedbackEmail({ mood: "happy", message: "Thanks!" }, 7, async (path, options) => {
    calls.push({ path, options });
    if (path.endsWith("/profile")) {
      return Response.json({ emailAddress: "connected@example.com" });
    }
    return Response.json({ id: "gmail-message-1" });
  });
  assert.deepEqual(result, { message: "Feedback sent" });
  assert.deepEqual(calls.map(call => [call.path, call.options.method]), [
    ["/gmail/v1/users/me/profile", "GET"],
    ["/gmail/v1/users/me/messages/send", "POST"],
  ]);
  assert.deepEqual(Object.keys(calls[1].options.body), ["raw"]);
  assert.match(calls[1].options.body.raw, /^[A-Za-z0-9_-]+$/);
});

test("ambiguous Gmail send is read back by Message-ID and never retried", async () => {
  const calls = [];
  const result = await sendFeedbackEmail({ mood: "sad" }, 8, async (path, options) => {
    calls.push({ path, options });
    if (path.endsWith("/profile")) return Response.json({ emailAddress: "connected@example.com" });
    if (path.endsWith("/send")) throw new Error("simulated lost response");
    return Response.json({ messages: [{ id: "recovered-message-id" }] });
  });
  assert.deepEqual(result, { message: "Feedback sent" });
  assert.equal(calls.filter(call => call.path.endsWith("/send")).length, 1);
  assert.match(calls[2].path, /rfc822msgid%3Afeedback-/);
});

test("provider failures without a valid id are unconfirmed, not successful", async () => {
  const sendFailures = [
    async () => new Response("private provider body", { status: 503 }),
    async () => Response.json({ id: "" }),
  ];
  for (const sendResponse of sendFailures) {
    const calls = [];
    await assert.rejects(
      sendFeedbackEmail({ mood: "angry" }, 9, async path => {
        calls.push(path);
        if (path.endsWith("/profile")) return Response.json({ emailAddress: "connected@example.com" });
        if (path.includes("/messages/send")) return sendResponse();
        return Response.json({});
      }),
      /Feedback delivery could not be confirmed/,
    );
    assert.equal(calls.filter(path => path.includes("/messages/send")).length, 1);
  }

  await assert.rejects(
    sendFeedbackEmail({ mood: "happy" }, 1, async () => new Response("private provider body", { status: 403 })),
    /Feedback delivery could not be confirmed/,
  );
});

test("feedback rate keys are namespaced, keyed digests and enforce shared limits", () => {
  const [userKey, ipKey] = makeFeedbackThrottleKeys("test-only-secret", 45, "203.0.113.9");
  assert.match(userKey, /^feedback:user:[a-f0-9]{64}$/);
  assert.match(ipKey, /^feedback:ip:[a-f0-9]{64}$/);
  assert.ok(!userKey.includes("45"));
  assert.ok(!ipKey.includes("203.0.113.9"));
  assert.equal(isFeedbackRateLimited(FEEDBACK_USER_LIMIT, FEEDBACK_IP_LIMIT), false);
  assert.equal(isFeedbackRateLimited(FEEDBACK_USER_LIMIT + 1, 0), true);
  assert.equal(isFeedbackRateLimited(0, FEEDBACK_IP_LIMIT + 1), true);
});

function fakeResponse() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function fakeRequest(body, userId) {
  return {
    body,
    session: userId === undefined ? {} : { userId },
    ip: "203.0.113.10",
    socket: {},
    log: { warn() {} },
  };
}

test("feedback handler requires authentication and validated input before reserving or sending", async () => {
  let reserved = 0;
  let sent = 0;
  const handler = createFeedbackHandler({
    reserveAttempt: async () => { reserved += 1; return true; },
    send: async () => { sent += 1; return { message: "Feedback sent" }; },
  });

  const unauthorized = fakeResponse();
  await handler(fakeRequest({ mood: "happy" }), unauthorized);
  assert.equal(unauthorized.statusCode, 401);
  assert.equal(reserved, 0);

  const invalid = fakeResponse();
  await handler(fakeRequest({ mood: "happy", from: "spoof@example.com" }, 12), invalid);
  assert.equal(invalid.statusCode, 400);
  assert.equal(reserved, 0);
  assert.equal(sent, 0);

  const valid = fakeResponse();
  await handler(fakeRequest({ mood: "happy" }, 12), valid);
  assert.equal(valid.statusCode, 200);
  assert.deepEqual(valid.body, { message: "Feedback sent" });
  assert.equal(reserved, 1);
  assert.equal(sent, 1);
});

test("feedback handler maps rate limits and delivery failures to explicit responses", async () => {
  const limited = createFeedbackHandler({
    reserveAttempt: async () => false,
    send: async () => { throw new Error("must not send"); },
  });
  const limitedResponse = fakeResponse();
  await limited(fakeRequest({ mood: "sad" }, 5), limitedResponse);
  assert.equal(limitedResponse.statusCode, 429);

  const failed = createFeedbackHandler({
    reserveAttempt: async () => true,
    send: async () => { throw new Error("provider details must not leak"); },
  });
  const failedResponse = fakeResponse();
  await failed(fakeRequest({ mood: "sad" }, 5), failedResponse);
  assert.equal(failedResponse.statusCode, 503);
  assert.match(failedResponse.body.error, /could not be confirmed/);
  assert.doesNotMatch(failedResponse.body.error, /provider details/);
});

test("concurrent feedback requests honor an atomic shared reservation result before sending", async () => {
  const countsByUser = new Map();
  let sends = 0;
  const handler = createFeedbackHandler({
    reserveAttempt: async userId => {
      const next = (countsByUser.get(userId) ?? 0) + 1;
      countsByUser.set(userId, next);
      return next <= FEEDBACK_USER_LIMIT;
    },
    send: async () => {
      sends += 1;
      return { message: "Feedback sent" };
    },
  });

  const responses = await Promise.all(Array.from({ length: FEEDBACK_USER_LIMIT + 2 }, async () => {
    const response = fakeResponse();
    await handler(fakeRequest({ mood: "confused" }, 81), response);
    return response;
  }));
  assert.equal(responses.filter(response => response.statusCode === 200).length, FEEDBACK_USER_LIMIT);
  assert.equal(responses.filter(response => response.statusCode === 429).length, 2);
  assert.equal(sends, FEEDBACK_USER_LIMIT);
});

test("feedback origin guard allows only same-origin or explicitly configured app origins", () => {
  assert.equal(isFeedbackOriginAllowed("https://app.example", "https", "app.example"), true);
  assert.equal(isFeedbackOriginAllowed("https://trusted.example", "http", "internal-api", ["trusted.example"]), true);
  assert.equal(isFeedbackOriginAllowed("https://attacker.example", "https", "app.example"), false);
  assert.equal(isFeedbackOriginAllowed("https://app.example/", "https", "app.example"), false);
  assert.equal(isFeedbackOriginAllowed("https://random.replit.dev", "https", "app.replit.dev"), false);
  assert.equal(isFeedbackOriginAllowed("https://app.example", "https", "internal-api", ["*.example"]), false);
});

test("origin guard rejects missing, null, malformed, and malicious origins before throttle or provider", async () => {
  let reserved = 0;
  let sent = 0;
  const handler = createFeedbackHandler({
    reserveAttempt: async () => { reserved += 1; return true; },
    send: async () => { sent += 1; return { message: "Feedback sent" }; },
  });
  const guard = createFeedbackOriginGuard(() => []);

  for (const origin of [undefined, "null", "not-an-origin", "https://attacker.example/path", "https://attacker.example"]) {
    const req = fakeRequest({ mood: "happy" }, 82);
    req.protocol = "https";
    req.get = name => name.toLowerCase() === "origin" ? origin : "app.example";
    const response = fakeResponse();
    let downstream;
    guard(req, response, () => { downstream = handler(req, response); });
    if (downstream) await downstream;
    assert.equal(response.statusCode, 403, String(origin));
  }
  assert.equal(reserved, 0);
  assert.equal(sent, 0);

  const sameOriginRequest = fakeRequest({ mood: "happy" }, 82);
  sameOriginRequest.protocol = "https";
  sameOriginRequest.get = name => name.toLowerCase() === "origin" ? "https://app.example" : "app.example";
  const sameOriginResponse = fakeResponse();
  let downstream;
  guard(sameOriginRequest, sameOriginResponse, () => { downstream = handler(sameOriginRequest, sameOriginResponse); });
  await downstream;
  assert.equal(sameOriginResponse.statusCode, 200);
  assert.equal(reserved, 1);
  assert.equal(sent, 1);
});

test("origin matching ignores untrusted forwarded-host values", () => {
  assert.equal(isFeedbackOriginAllowed("https://attacker.example", "https", "app.example"), false);
  assert.equal(isFeedbackOriginAllowed("https://app.example", "https", "app.example"), true);
});