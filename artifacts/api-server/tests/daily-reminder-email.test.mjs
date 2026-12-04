import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDailyReminderContent,
  buildDailyReminderRawEmail,
  sendDailyReminderEmail,
} from "../src/lib/dailyReminderEmail.ts";
import {
  getReminderLocalTime,
  isReminderTimeDue,
  matchesDailyReminderCronSecret,
  dailyReminderLockKey,
} from "../src/lib/dailyReminderPolicy.ts";

const baseInput = {
  userId: 12,
  storeId: 34,
  recipient: "owner@example.com",
  storeName: "Corner Shop",
  localDate: "2026-12-03",
  appUrl: "https://cashchatter.example",
};

function decodeRaw(raw) {
  return Buffer.from(raw.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString("utf8");
}

test("daily reminder scheduling uses the configured timezone and respects the saved time", () => {
  const local = getReminderLocalTime(new Date("2026-12-03T14:30:00.000Z"), "Asia/Kolkata");
  assert.deepEqual(local, { date: "2026-12-03", hour: 20, minute: 0 });
  assert.equal(isReminderTimeDue({ hour: 19, minute: 59 }, "20:00"), false);
  assert.equal(isReminderTimeDue({ hour: 20, minute: 0 }, "20:00"), true);
  assert.equal(isReminderTimeDue({ hour: 20, minute: 4 }, "20:00"), true);
  assert.equal(isReminderTimeDue({ hour: 20, minute: 5 }, "20:00"), false);
  assert.equal(isReminderTimeDue({ hour: 20, minute: 0 }, "25:00"), false);
});

test("cron authentication requires a constant-time-compatible strong secret match", () => {
  const secret = "a-strong-cron-secret-at-least-32-chars";
  assert.equal(matchesDailyReminderCronSecret(secret, secret), true);
  assert.equal(matchesDailyReminderCronSecret("wrong-secret", secret), false);
  assert.equal(matchesDailyReminderCronSecret(undefined, secret), false);
  assert.equal(matchesDailyReminderCronSecret("short", "short"), false);
  const lockKey = dailyReminderLockKey(7, 14, "2026-12-03");
  assert.equal(typeof lockKey, "bigint");
  assert.ok(lockKey >= 0n && lockKey < 2n ** 60n);
  assert.notEqual(dailyReminderLockKey(7, 14, "2026-12-03"), dailyReminderLockKey(7, 14, "2026-12-04"));
});

test("no-entry reminder includes the requested wording, store, and working app buttons", () => {
  const content = buildDailyReminderContent({ ...baseInput, summary: null });
  assert.match(content.subject, /No entries yet for Corner Shop/);
  assert.match(content.text, /No entries yet today for Corner Shop — log today's sales or expenses in under 10 seconds!/);
  assert.match(content.html, /Open Cash Chatter/);
  assert.match(content.html, /https:\/\/cashchatter\.example\/dashboard/);
  assert.match(content.html, /https:\/\/cashchatter\.example\/settings/);
});

test("summary email uses Indian currency formatting and breaks down Cash, UPI, and other methods", () => {
  const input = {
    ...baseInput,
    summary: {
      currency: "INR",
      moneyIn: 1250,
      expense: 250,
      profit: 1000,
      cashIn: 700,
      cashOut: 100,
      upiIn: 550,
      upiOut: 150,
      otherIn: 0,
      otherOut: 0,
    },
  };
  const content = buildDailyReminderContent(input);
  assert.match(content.text, /Money In: ₹1,250\.00/);
  assert.match(content.text, /Cost \/ Expenses: ₹250\.00/);
  assert.match(content.text, /Profit: ₹1,000\.00/);
  assert.match(content.text, /Cash — Money in: ₹700\.00 · Money out: ₹100\.00/);
  assert.match(content.text, /UPI — Money in: ₹550\.00 · Money out: ₹150\.00/);
  assert.doesNotMatch(content.text, /Other methods/);
  assert.match(content.html, /Payment methods/);
  assert.equal(content.messageId, buildDailyReminderContent(input).messageId);
});

test("MIME email contains UTF-8 plain text and HTML alternatives without header injection", () => {
  const content = buildDailyReminderContent({ ...baseInput, summary: null });
  const raw = decodeRaw(buildDailyReminderRawEmail("sender@example.com", baseInput.recipient, content));
  assert.match(raw, /From: sender@example\.com\r\n/);
  assert.match(raw, /To: owner@example\.com\r\n/);
  assert.match(raw, /Message-ID: <daily-[a-f0-9]{64}@cashchatter\.invalid>/);
  assert.match(raw, /Content-Type: multipart\/alternative/);
  assert.match(raw, /Content-Type: text\/plain; charset=UTF-8/);
  assert.match(raw, /Content-Type: text\/html; charset=UTF-8/);
  assert.throws(() => buildDailyReminderRawEmail(
    "sender@example.com",
    "owner@example.com\r\nBcc: bad@example.com",
    content,
  ));
});

test("Gmail delivery checks the deterministic message id before sending", async () => {
  const calls = [];
  const result = await sendDailyReminderEmail({ ...baseInput, summary: null }, async (path, options) => {
    calls.push({ path, options });
    if (path.includes("/messages?q=")) return Response.json({});
    if (path.endsWith("/profile")) return Response.json({ emailAddress: "sender@example.com" });
    return Response.json({ id: "gmail-message-1" });
  });
  assert.equal(result, "sent");
  assert.deepEqual(calls.map(call => [call.path.split("?")[0], call.options.method]), [
    ["/gmail/v1/users/me/messages", "GET"],
    ["/gmail/v1/users/me/profile", "GET"],
    ["/gmail/v1/users/me/messages/send", "POST"],
  ]);
  assert.deepEqual(Object.keys(calls[2].options.body), ["raw"]);
});

test("repeat cron call skips an already-sent message and ambiguous sends are checked by Message-ID", async () => {
  const existingCalls = [];
  const alreadySent = await sendDailyReminderEmail({ ...baseInput, summary: null }, async (path, options) => {
    existingCalls.push({ path, options });
    return Response.json({ messages: [{ id: "found-in-gmail" }] });
  });
  assert.equal(alreadySent, "already-sent");
  assert.equal(existingCalls.length, 1);
  assert.ok(existingCalls[0].path.includes("rfc822msgid%3Adaily-"));

  const ambiguousCalls = [];
  const recovered = await sendDailyReminderEmail({ ...baseInput, summary: null }, async (path, options) => {
    ambiguousCalls.push(path);
    if (path.includes("/messages?q=")) {
      return ambiguousCalls.length > 1
        ? Response.json({ messages: [{ id: "recovered" }] })
        : Response.json({});
    }
    if (path.endsWith("/profile")) return Response.json({ emailAddress: "sender@example.com" });
    throw new Error("Connection lost after send");
  });
  assert.equal(recovered, "sent");
  assert.equal(ambiguousCalls.filter(path => path.endsWith("/send")).length, 1);
  assert.equal(ambiguousCalls.filter(path => path.includes("/messages?q=")).length, 2);
});
