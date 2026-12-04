import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import {
  canSendRegistrationCode,
  classifyRegistrationCodeAttempt,
  digestRegistrationCode,
  REGISTRATION_CODE_ATTEMPT_LIMIT,
  REGISTRATION_CODE_SEND_COOLDOWN_MS,
  REGISTRATION_CODE_SEND_LIMIT,
  REGISTRATION_CODE_SEND_WINDOW_MS,
  REGISTRATION_CODE_TTL_MS,
  registrationCodeCleanupCutoff,
} from "../src/lib/registrationCodePolicy.ts";
import {
  buildRegistrationVerificationRawEmail,
  sendRegistrationVerificationEmail,
} from "../src/lib/registrationEmail.ts";
import {
  createRegistrationHandler,
  createRegistrationResendHandler,
} from "../src/lib/registrationHandler.ts";
import {
  ChangePinBody,
  LoginBody,
  RegisterBody,
} from "@workspace/api-zod";

const TEST_SECRET = "registration-test-secret";
const FIXED_CODE = "042681";

function decodeRaw(raw) {
  return Buffer.from(
    raw.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - raw.length % 4) % 4),
    "base64",
  ).toString("utf8");
}

function decodeEmailBody(message) {
  const encodedBody = message.split("\r\n\r\n")[1].replaceAll("\r\n", "").trim();
  return Buffer.from(encodedBody, "base64").toString("utf8");
}

function makeFixture(options = {}) {
  const state = { challenge: null, users: [], sentRaw: null, sentCodes: [], warnings: [] };
  const proxy = async (path, requestOptions = {}) => {
    if (path.endsWith("/profile")) {
      return Response.json({ emailAddress: "cashchatter@gmail.com" });
    }
    if (path.endsWith("/send")) {
      state.sentRaw = requestOptions.body.raw;
      if (options.deliveryFails) return new Response("provider unavailable", { status: 503 });
      return Response.json({ id: "gmail-registration-message" });
    }
    throw new Error("Unexpected Gmail request");
  };

  const dependencies = {
    accountExists: async mobile => state.users.some(user => user.mobile === mobile),
    sendCode: async (mobile, email, code, mode) => {
      if (mode === "resend" && !state.challenge) return "missing";
      if (mode === "resend" && state.challenge.email !== email) return "email_mismatch";
      if (options.sendResult && options.sendResult !== "sent" &&
        (mode === "resend" || options.failInitialSend)) return options.sendResult;
      await sendRegistrationVerificationEmail(email, code, proxy);
      state.sentCodes.push(code);
      state.challenge = {
        mobile,
        email,
        hash: digestRegistrationCode(TEST_SECRET, mobile, email, code),
        expiresAt: options.expired ? new Date(Date.now() - 1) : new Date(Date.now() + REGISTRATION_CODE_TTL_MS),
        attempts: options.throttled ? REGISTRATION_CODE_ATTEMPT_LIMIT : 0,
      };
      return "sent";
    },
    createAccount: async (mobile, pin, email, emailVerified) => {
      const id = state.users.length + 1;
      state.users.push({ id, mobile, pin, email, emailVerified });
      return id;
    },
    verifyAndCreate: async (mobile, email, code, pin) => {
      const challenge = state.challenge;
      if (!challenge || challenge.mobile !== mobile) return { kind: "incorrect" };
      const matches = challenge.email === email &&
        challenge.hash === digestRegistrationCode(TEST_SECRET, mobile, email, code);
      const result = classifyRegistrationCodeAttempt(
        challenge.expiresAt, challenge.attempts, matches, new Date(),
      );
      if (result === "expired") return { kind: "expired" };
      if (result === "throttled") return { kind: "throttled" };
      if (result === "incorrect") {
        challenge.attempts += 1;
        return { kind: "incorrect" };
      }
      const id = state.users.length + 1;
      state.users.push({ id, mobile, pin, email, emailVerified: true });
      state.challenge = null;
      return { kind: "created", userId: id };
    },
    generateCode: () => String(Number(FIXED_CODE) + state.sentCodes.length).padStart(6, "0"),
  };
  return {
    handler: createRegistrationHandler(dependencies),
    resendHandler: createRegistrationResendHandler(dependencies),
    state,
  };
}

function fakeResponse() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function call(handler, body, state = {}) {
  const res = fakeResponse();
  const req = {
    body,
    session: {},
    log: { warn(fields) { state.warnings?.push(fields); } },
  };
  await handler(req, res);
  return { req, res };
}

test("registration code TTL, send cooldown, hourly cap, and attempt limit are enforced", () => {
  const now = new Date("2026-10-19T00:00:00.000Z");
  assert.equal(
    canSendRegistrationCode(1, new Date(now.getTime() - 10_000), new Date(now.getTime() - 10_000), now),
    false,
  );
  assert.equal(
    canSendRegistrationCode(1, new Date(now.getTime() - 10_000), new Date(now.getTime() - REGISTRATION_CODE_SEND_COOLDOWN_MS), now),
    true,
  );
  assert.equal(
    canSendRegistrationCode(REGISTRATION_CODE_SEND_LIMIT, new Date(now.getTime() - 1), new Date(now.getTime() - REGISTRATION_CODE_SEND_COOLDOWN_MS), now),
    false,
  );
  assert.equal(
    canSendRegistrationCode(REGISTRATION_CODE_SEND_LIMIT, new Date(now.getTime() - REGISTRATION_CODE_SEND_WINDOW_MS), new Date(now.getTime() - REGISTRATION_CODE_SEND_COOLDOWN_MS), now),
    true,
  );
  assert.equal(
    registrationCodeCleanupCutoff(now).getTime(),
    now.getTime() - REGISTRATION_CODE_SEND_WINDOW_MS,
  );

  const expiry = new Date(now.getTime() + REGISTRATION_CODE_TTL_MS);
  assert.equal(classifyRegistrationCodeAttempt(expiry, 0, true, now), "valid");
  assert.equal(classifyRegistrationCodeAttempt(new Date(now.getTime() - 1), 0, true, now), "expired");
  assert.equal(classifyRegistrationCodeAttempt(expiry, 0, false, now), "incorrect");
  assert.equal(classifyRegistrationCodeAttempt(expiry, REGISTRATION_CODE_ATTEMPT_LIMIT, true, now), "throttled");
  assert.equal(classifyRegistrationCodeAttempt(expiry, REGISTRATION_CODE_ATTEMPT_LIMIT - 1, false, now), "throttled");
});

test("email signup sends a Gmail verification code and creates the account only after confirmation", async () => {
  const { handler, state } = makeFixture();
  const start = await call(handler, {
    mobile: "9876543210", pin: "583214", email: "Owner@Example.com",
  });

  assert.equal(start.res.statusCode, 200);
  assert.equal(start.res.body.verificationRequired, true);
  assert.equal(start.res.body.user, null);
  assert.equal(state.users.length, 0);
  assert.ok(state.sentRaw);
  const message = decodeRaw(state.sentRaw);
  assert.match(message, /To: owner@example\.com\r\n/);
  assert.match(message, /Subject: Verify your Cash Chatter account\r\n/);
  const body = decodeEmailBody(message);
  const code = body.match(/(?:^|\n)(\d{6})(?:\n|$)/)?.[1];
  assert.equal(code, FIXED_CODE);
  assert.ok(!state.sentRaw.includes(FIXED_CODE));

  const finish = await call(handler, {
    mobile: "9876543210", pin: "583214", email: "owner@example.com", verificationCode: code,
  });
  assert.equal(finish.res.statusCode, 200);
  assert.equal(finish.res.body.isNewUser, true);
  assert.equal(finish.res.body.verificationRequired, false);
  assert.equal(finish.res.body.verificationSkipped, false);
  assert.equal(finish.req.session.userId, 1);
  assert.deepEqual(state.users, [{
    id: 1, mobile: "9876543210", pin: "583214", email: "owner@example.com", emailVerified: true,
  }]);
});

test("signup without email creates an account immediately without contacting Gmail", async () => {
  const { handler, state } = makeFixture();
  const result = await call(handler, { mobile: "9876543210", pin: "583214" });
  assert.equal(result.res.statusCode, 200);
  assert.equal(result.res.body.isNewUser, true);
  assert.equal(result.res.body.verificationRequired, false);
  assert.equal(result.res.body.verificationSkipped, false);
  assert.equal(result.req.session.userId, 1);
  assert.equal(state.sentRaw, null);
  assert.deepEqual(state.users, [{
    id: 1, mobile: "9876543210", pin: "583214", email: null, emailVerified: false,
  }]);
});

test("ordinary PIN sign-in, signup, and changes require exactly six digits", () => {
  const mobile = "9876543210";
  assert.equal(LoginBody.safeParse({ mobile, pin: "583214" }).success, true);
  assert.equal(LoginBody.safeParse({ mobile, pin: "4321" }).success, false);
  assert.equal(RegisterBody.safeParse({ mobile, pin: "583214" }).success, true);
  assert.equal(RegisterBody.safeParse({ mobile, pin: "4321" }).success, false);
  assert.equal(ChangePinBody.safeParse({ currentPin: "583214", newPin: "682913" }).success, true);
  assert.equal(ChangePinBody.safeParse({ currentPin: "4321", newPin: "682913" }).success, false);
});

test("email delivery failure is logged without exposing the code and never creates an account", async () => {
  const { handler, state } = makeFixture({ deliveryFails: true });
  const result = await call(handler, {
    mobile: "9876543210", pin: "583214", email: "owner@example.com",
  }, state);
  assert.equal(result.res.statusCode, 503);
  assert.match(result.res.body.error, /continue without email/i);
  assert.equal(state.users.length, 0);
  assert.deepEqual(state.warnings, [{ reason: "delivery_failed" }]);
  assert.ok(!JSON.stringify(state.warnings).includes(FIXED_CODE));
});

test("rate-limited email signup does not create an unverified account", async () => {
  const { handler, state } = makeFixture({ sendResult: "cooldown", failInitialSend: true });
  const result = await call(handler, {
    mobile: "9876543210", pin: "583214", email: "owner@example.com",
  }, state);
  assert.equal(result.res.statusCode, 429);
  assert.match(result.res.body.error, /1 minute/i);
  assert.equal(state.users.length, 0);
  assert.equal(result.req.session.userId, undefined);
});

test("resending a signup code replaces the expired code without creating an account", async () => {
  const { handler, resendHandler, state } = makeFixture();
  await call(handler, {
    mobile: "9876543210", pin: "583214", email: "owner@example.com",
  });
  const oldCode = state.sentCodes[0];
  state.challenge.expiresAt = new Date(Date.now() - 1);

  const resent = await call(resendHandler, {
    mobile: "9876543210", email: "owner@example.com",
  });
  assert.equal(resent.res.statusCode, 200);
  assert.equal(resent.res.body.message, "Verification code sent");
  assert.equal(state.users.length, 0);
  const newCode = state.sentCodes[1];
  assert.notEqual(newCode, oldCode);

  const oldCodeResult = await call(handler, {
    mobile: "9876543210", pin: "583214", email: "owner@example.com", verificationCode: oldCode,
  });
  assert.equal(oldCodeResult.res.statusCode, 400);
  assert.equal(state.users.length, 0);

  const verified = await call(handler, {
    mobile: "9876543210", pin: "583214", email: "owner@example.com", verificationCode: newCode,
  });
  assert.equal(verified.res.statusCode, 200);
  assert.equal(state.users[0].emailVerified, true);
});

test("resend cooldown and send-limit responses never create accounts", async () => {
  for (const [sendResult, expectedMessage] of [
    ["cooldown", /1 minute/i],
    ["limit", /3 verification codes per hour/i],
  ]) {
    const { handler, resendHandler, state } = makeFixture({ sendResult });
    await call(handler, {
      mobile: "9876543210", pin: "583214", email: "owner@example.com",
    });
    const result = await call(resendHandler, {
      mobile: "9876543210", email: "owner@example.com",
    });
    assert.equal(result.res.statusCode, 429);
    assert.match(result.res.body.error, expectedMessage);
    assert.equal(state.users.length, 0);
  }
});

test("concurrent resend requests respect the persisted cooldown and hourly cap", {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const [{ db, pool, authRegistrationEmailCodesTable, usersTable }, {
    digestRegistrationCode,
    reserveRegistrationCode,
  }] = await Promise.all([
    import("@workspace/db"),
    import("../src/lib/registrationCodes.ts"),
  ]);

  let mobile;
  t.after(async () => {
    if (mobile) {
      await db.delete(authRegistrationEmailCodesTable)
        .where(eq(authRegistrationEmailCodesTable.mobile, mobile));
    }
    await pool.end();
  });

  let suffix = 0;
  let mobileAllocated = false;
  const processPart = String(process.pid).slice(-6).padStart(6, "0");
  while (suffix < 1000) {
    mobile = `9${processPart}${String(suffix++).padStart(3, "0")}`;
    const [existingUser] = await db.select({ id: usersTable.id })
      .from(usersTable).where(eq(usersTable.mobile, mobile)).limit(1);
    const [existingChallenge] = await db.select({ mobile: authRegistrationEmailCodesTable.mobile })
      .from(authRegistrationEmailCodesTable)
      .where(eq(authRegistrationEmailCodesTable.mobile, mobile))
      .limit(1);
    if (!existingUser && !existingChallenge) {
      mobileAllocated = true;
      break;
    }
  }
  assert.ok(mobileAllocated, "could not allocate an isolated test mobile number");

  const email = `registration-${mobile}@example.test`;
  const initialCode = "123456";
  const secret = "concurrent-registration-test-secret";
  const startedAt = new Date();
  const sendWindowStartedAt = new Date(startedAt.getTime() - 5 * 60 * 1000);
  await db.insert(authRegistrationEmailCodesTable).values({
    mobile,
    email,
    codeHash: digestRegistrationCode(secret, mobile, email, initialCode),
    expiresAt: new Date(startedAt.getTime() + REGISTRATION_CODE_TTL_MS),
    attemptCount: 0,
    sendCount: 1,
    sendWindowStartedAt,
    lastSentAt: new Date(
      startedAt.getTime() - REGISTRATION_CODE_SEND_COOLDOWN_MS - 2_000,
    ),
  });

  const sentCodes = [];
  let nextCode = 200_000;
  const resendHandler = createRegistrationResendHandler({
    accountExists: async candidateMobile => {
      const [user] = await db.select({ id: usersTable.id })
        .from(usersTable).where(eq(usersTable.mobile, candidateMobile)).limit(1);
      return user !== undefined;
    },
    sendCode: async (candidateMobile, candidateEmail, code) => {
      const result = await reserveRegistrationCode(
        candidateMobile,
        candidateEmail,
        digestRegistrationCode(secret, candidateMobile, candidateEmail, code),
        true,
      );
      if (result === "reserved") {
        sentCodes.push(code);
        return "sent";
      }
      return result;
    },
    generateCode: () => String(nextCode++).padStart(6, "0"),
  });
  const burst = () => Promise.all(Array.from({ length: 12 }, () => call(
    resendHandler,
    { mobile, email },
  )));
  const readChallenge = async () => {
    const [challenge] = await db.select().from(authRegistrationEmailCodesTable)
      .where(eq(authRegistrationEmailCodesTable.mobile, mobile));
    return challenge;
  };
  const assertNoAccount = async () => {
    const users = await db.select({
      id: usersTable.id,
      email: usersTable.email,
      emailVerifiedAt: usersTable.emailVerifiedAt,
    }).from(usersTable).where(eq(usersTable.mobile, mobile));
    assert.deepEqual(users, [], "resend requests must not create or verify an account");
  };

  const firstBurstStartedAt = Date.now();
  const firstBurst = await burst();
  assert.equal(
    firstBurst.filter(result => result.res.statusCode === 200).length,
    1,
    JSON.stringify(firstBurst.map(result => [result.res.statusCode, result.res.body])),
  );
  const cooldownResults = firstBurst.filter(result => result.res.statusCode === 429);
  assert.equal(cooldownResults.length, 11);
  assert.ok(cooldownResults.every(result => /1 minute/i.test(result.res.body.error)));
  assert.equal(sentCodes.length, 1);

  let challenge = await readChallenge();
  assert.equal(challenge.sendCount, 2);
  assert.ok(challenge.lastSentAt.getTime() >= firstBurstStartedAt);
  assert.equal(
    challenge.codeHash,
    digestRegistrationCode(secret, mobile, email, sentCodes[0]),
    "the successful resend digest must be the one persisted",
  );
  await assertNoAccount();

  await db.update(authRegistrationEmailCodesTable).set({
    lastSentAt: new Date(Date.now() - REGISTRATION_CODE_SEND_COOLDOWN_MS - 2_000),
  }).where(eq(authRegistrationEmailCodesTable.mobile, mobile));
  const secondBurst = await burst();
  assert.equal(secondBurst.filter(result => result.res.statusCode === 200).length, 1);
  const limitResults = secondBurst.filter(result => result.res.statusCode === 429);
  assert.equal(limitResults.length, 11);
  assert.ok(limitResults.every(result => /3 verification codes per hour/i.test(result.res.body.error)));
  assert.equal(sentCodes.length, 2);

  challenge = await readChallenge();
  assert.equal(challenge.sendCount, REGISTRATION_CODE_SEND_LIMIT);
  assert.equal(
    challenge.codeHash,
    digestRegistrationCode(secret, mobile, email, sentCodes[1]),
    "the final allowed resend digest must be persisted",
  );
  await assertNoAccount();

  await db.update(authRegistrationEmailCodesTable).set({
    lastSentAt: new Date(Date.now() - REGISTRATION_CODE_SEND_COOLDOWN_MS - 2_000),
  }).where(eq(authRegistrationEmailCodesTable.mobile, mobile));
  const beforeCappedBurst = await readChallenge();
  const cappedBurst = await burst();
  assert.equal(cappedBurst.filter(result => result.res.statusCode === 429).length, 12);
  assert.ok(cappedBurst.every(result => /3 verification codes per hour/i.test(result.res.body.error)));
  assert.equal(sentCodes.length, 2, "the hourly cap must prevent any additional send");
  challenge = await readChallenge();
  assert.equal(challenge.sendCount, REGISTRATION_CODE_SEND_LIMIT);
  assert.equal(challenge.lastSentAt.getTime(), beforeCappedBurst.lastSentAt.getTime());
  assert.equal(challenge.codeHash, beforeCappedBurst.codeHash);
  await assertNoAccount();
});

test("incorrect, expired, and throttled email codes never create an account", async () => {
  for (const [options, code, expectedStatus] of [
    [{}, "999999", 400],
    [{ expired: true }, FIXED_CODE, 410],
    [{ throttled: true }, FIXED_CODE, 429],
  ]) {
    const { handler, state } = makeFixture(options);
    await call(handler, { mobile: "9876543210", pin: "583214", email: "owner@example.com" });
    const result = await call(handler, {
      mobile: "9876543210", pin: "583214", email: "owner@example.com", verificationCode: code,
    });
    assert.equal(result.res.statusCode, expectedStatus);
    assert.equal(state.users.length, 0);
    assert.equal(result.req.session.userId, undefined);
  }
});

test("Gmail raw-message builder rejects header injection and stores only a keyed digest", () => {
  assert.throws(
    () => buildRegistrationVerificationRawEmail(
      "sender@example.com", "victim@example.com\r\nBcc: other@example.com", FIXED_CODE,
      "<registration-123e4567-e89b-12d3-a456-426614174000@cashchatter.invalid>",
    ),
  );
  const digest = digestRegistrationCode(TEST_SECRET, "9876543210", "owner@example.com", FIXED_CODE);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, FIXED_CODE);
});
