import { Router } from "express";
import bcrypt from "bcryptjs";
import { authRegistrationEmailCodesTable, db, usersTable } from "@workspace/db";
import { createEmailProxy } from "../lib/emailTransport";
import { and, eq, sql } from "drizzle-orm";
import {
  ChangePinBody, ChangePinResponse, CompletePinRecoveryBody, LoginBody,
  CompletePinRecoveryResponse, UpgradeLegacyPinBody, RequestPinRecoveryBody, RequestPinRecoveryResponse,
  LogoutResponse,
} from "@workspace/api-zod";
import {
  clearUserPinFailures, isAuthRateLimited, makeAuthThrottleKey, recordFailedAuth,
} from "../lib/authRateLimit";
import { authenticateWithPin } from "../lib/pinLogin";
import { upgradeLegacyPin } from "../lib/pinUpgrade";
import {
  digestRegistrationCode,
  generateRegistrationCode,
  reserveRegistrationCode,
  verifyRegistrationCodeAndCreateUser,
} from "../lib/registrationCodes";
import { sendRegistrationVerificationEmail, type GmailProxy } from "../lib/registrationEmail";
import {
  createRegistrationHandler,
  createRegistrationResendHandler,
  type RegistrationDependencies,
} from "../lib/registrationHandler";
import { sessionStore } from "../lib/sessionStore";
import { establishAuthenticatedSession } from "../lib/authSession";
import { establishAuthenticatedSessionWithNotice } from "../lib/newDeviceSignInNotice";
import {
  digestPinRecoveryCode,
  generatePinRecoveryCode,
} from "../lib/pinRecoveryPolicy";
import {
  completePinRecovery,
  reservePinRecoveryCode,
} from "../lib/pinRecovery";
import { notifyPinReset, sendPinRecoveryEmail } from "../lib/pinRecoveryEmail";
import { createAuthSessionsRouter } from "./authSessions";

declare module "express-session" {
  interface SessionData {
    userId: number;
  }
}

const router = Router();

router.post("/auth/login", async (req, res) => {
  const parsed = LoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { mobile, pin } = parsed.data;

  if (!/^\d{10}$/.test(mobile)) {
    res.status(400).json({ error: "Mobile number must be 10 digits" });
    return;
  }
  if (!/^\d{6}$/.test(pin)) {
    res.status(400).json({ error: "PIN must be exactly 6 digits" });
    return;
  }

  const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
  const throttleKey = makeAuthThrottleKey(process.env.SESSION_SECRET!, ip, mobile);

  const result = await authenticateWithPin({
    mobile,
    pin,
    throttleKey,
    findUser: async mobileNumber => {
      const [user] = await db.select({
        id: usersTable.id,
        pinHash: usersTable.pinHash,
      }).from(usersTable).where(eq(usersTable.mobile, mobileNumber)).limit(1);
      return user;
    },
    isRateLimited: isAuthRateLimited,
    comparePin: (candidate, pinHash) => bcrypt.compare(candidate, pinHash),
    afterAuthenticated: async id => {
      await db.transaction(async tx => {
        await tx.update(usersTable).set({ pinUpgradeRequired: false })
          .where(eq(usersTable.id, id));
        await clearUserPinFailures(tx, id);
      });
    },
    establishSession: (id, pinHash) => establishAuthenticatedSessionWithNotice(req, id, pinHash),
    recordFailedAuth,
  });

  if (result.kind === "missing") {
    res.json({ user: null, isNewUser: true, requiresConfirmation: true });
    return;
  }
  if (result.kind === "limited") {
    res.status(429).json({ error: "Too many attempts. Wait up to 2 minutes before trying again." });
    return;
  }
  if (result.kind === "incorrect" || result.kind === "credentials-changed") {
    res.status(401).json({ error: "Incorrect mobile number or PIN" });
    return;
  }
  res.json({ user: { id: result.userId, mobile }, isNewUser: false, requiresConfirmation: false });
});

router.post("/auth/pin/upgrade", async (req, res): Promise<void> => {
  const parsed = UpgradeLegacyPinBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a 10-digit mobile number, old 4-digit PIN, and new 6-digit PIN" });
    return;
  }
  const { mobile, oldPin, newPin } = parsed.data;
  const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
  const throttleKey = makeAuthThrottleKey(process.env.SESSION_SECRET!, ip, mobile);
  const result = await upgradeLegacyPin({
    mobile,
    oldPin,
    newPin,
    throttleKey,
    findUser: async mobileNumber => {
      const [user] = await db.select({
        id: usersTable.id,
        pinHash: usersTable.pinHash,
        pinUpgradeRequired: usersTable.pinUpgradeRequired,
      }).from(usersTable).where(eq(usersTable.mobile, mobileNumber)).limit(1);
      return user;
    },
    isRateLimited: isAuthRateLimited,
    comparePin: (candidate, pinHash) => bcrypt.compare(candidate, pinHash),
    hashPin: pin => bcrypt.hash(pin, 12),
    replacePin: async (userId, oldHash, newHash) => db.transaction(async tx => {
      const [user] = await tx.select({
        pinHash: usersTable.pinHash,
        pinUpgradeRequired: usersTable.pinUpgradeRequired,
      }).from(usersTable).where(eq(usersTable.id, userId)).for("update").limit(1);
      if (!user || !user.pinUpgradeRequired || user.pinHash !== oldHash) return false;

      await tx.update(usersTable).set({
        pinHash: newHash,
        pinUpgradeRequired: false,
      }).where(and(eq(usersTable.id, userId), eq(usersTable.pinHash, oldHash)));
      await clearUserPinFailures(tx, userId);
      await tx.execute(sql`DELETE FROM session WHERE sess->>'userId' = ${String(userId)}`);
      return true;
    }),
    recordFailedAuth,
    establishSession: (userId, pinHash) => establishAuthenticatedSessionWithNotice(req, userId, pinHash),
  });

  if (result.kind === "limited") {
    res.status(429).json({ error: "Too many attempts. Wait up to 2 minutes before trying again." });
    return;
  }
  if (result.kind === "incorrect") {
    res.status(401).json({ error: "Could not verify the old PIN. Check the number and try again." });
    return;
  }
  if (result.kind === "session-failed") {
    res.status(503).json({ error: "Your new six-digit PIN was saved, but sign-in could not start. Please sign in with it." });
    return;
  }
  res.json({
    user: { id: result.userId, mobile },
    isNewUser: false,
    requiresConfirmation: false,
  });
});

const registrationDependencies: RegistrationDependencies = {
  accountExists: async mobile => {
    const [existing] = await db.select({ id: usersTable.id })
      .from(usersTable).where(eq(usersTable.mobile, mobile)).limit(1);
    return existing !== undefined;
  },
  sendCode: async (mobile, email, code, mode) => {
    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error("Registration verification is unavailable");
    const codeHash = digestRegistrationCode(secret, mobile, email, code);
    const reservation = await reserveRegistrationCode(mobile, email, codeHash, mode === "resend");
    if (reservation !== "reserved") return reservation;
    const proxy = createEmailProxy();
    await sendRegistrationVerificationEmail(email, code, proxy);
    return "sent" as const;
  },
  createAccount: async (mobile, pin, email, emailVerified) => {
    const pinHash = await bcrypt.hash(pin, 10);
    const [newUser] = await db.insert(usersTable).values({
      mobile,
      pinHash,
      email,
      emailVerifiedAt: emailVerified ? new Date() : null,
      pinUpgradeRequired: false,
    }).onConflictDoNothing({ target: usersTable.mobile }).returning({ id: usersTable.id });
    if (newUser) {
      await db.delete(authRegistrationEmailCodesTable)
        .where(eq(authRegistrationEmailCodesTable.mobile, mobile));
    }
    return newUser?.id ?? null;
  },
  verifyAndCreate: async (mobile, email, code, pin) => {
    const secret = process.env.SESSION_SECRET;
    if (!secret) return { kind: "incorrect" };
    return verifyRegistrationCodeAndCreateUser(mobile, email, code, pin, secret);
  },
  generateCode: generateRegistrationCode,
};

const genericPinRecoveryMessage =
  "If a verified account matches those details, a recovery code will be sent.";

router.post("/auth/register", createRegistrationHandler(registrationDependencies));
router.post("/auth/register/resend", createRegistrationResendHandler(registrationDependencies));

router.post("/auth/logout", (req, res) => {
  req.session.destroy(() => {
    res.json(LogoutResponse.parse({ message: "Logged out" }));
  });
});

router.use(createAuthSessionsRouter());

router.post("/auth/pin-recovery/request", async (req, res): Promise<void> => {
  const parsed = RequestPinRecoveryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid 10-digit mobile number and email address" });
    return;
  }

  const mobile = parsed.data.mobile;
  const email = parsed.data.email.trim().toLowerCase();
  const response = RequestPinRecoveryResponse.parse({ message: genericPinRecoveryMessage });
  const [user] = await db.select({
    id: usersTable.id,
    email: usersTable.email,
    emailVerifiedAt: usersTable.emailVerifiedAt,
  }).from(usersTable).where(eq(usersTable.mobile, mobile)).limit(1);
  if (
    !user ||
    user.emailVerifiedAt === null ||
    user.email?.trim().toLowerCase() !== email
  ) {
    res.json(response);
    return;
  }

  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    res.json(response);
    return;
  }

  const code = generatePinRecoveryCode();
  const reservation = await reservePinRecoveryCode(
    user.id,
    mobile,
    email,
    digestPinRecoveryCode(secret, user.id, mobile, email, code),
  );
  if (reservation === "reserved") {
    try {
      const proxy = createEmailProxy();
      await sendPinRecoveryEmail(email, code, proxy);
    } catch {
      console.error("PIN recovery email delivery failed");
    }
  }
  res.json(response);
});

router.post("/auth/pin-recovery/verify", async (req, res): Promise<void> => {
  const parsed = CompletePinRecoveryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a 10-digit mobile number, 6-digit code, and 6-digit PIN" });
    return;
  }
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    res.status(503).json({ error: "PIN recovery is temporarily unavailable" });
    return;
  }

  const result = await completePinRecovery(
    parsed.data.mobile,
    parsed.data.verificationCode,
    parsed.data.newPin,
    secret,
  );
  if (result.kind === "reset") {
    try {
      await establishAuthenticatedSession(req, result.userId, result.pinHash);
    } catch {
      console.error("Could not start a session after PIN recovery");
      res.status(503).json({ error: "Your PIN was reset. Please sign in with your new six-digit PIN." });
      return;
    }
    await notifyPinReset(result.email);
    res.json(CompletePinRecoveryResponse.parse({
      message: "Your PIN has been reset.",
      user: { id: result.userId, mobile: result.mobile },
    }));
    return;
  }
  if (result.kind === "expired") {
    res.status(410).json({ error: "The recovery code has expired. Request a new code." });
    return;
  }
  if (result.kind === "throttled") {
    res.status(429).json({ error: "Too many incorrect recovery codes. Request a new code." });
    return;
  }
  res.status(400).json({ error: "The recovery code is incorrect or unavailable." });
});

router.post("/auth/change-pin", async (req, res): Promise<void> => {
  const userId = req.session?.userId;
  if (!userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const parsed = ChangePinBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Current PIN and new PIN must each be exactly 6 digits" });
    return;
  }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!user) {
    res.status(401).json({ error: "Current PIN is incorrect" });
    return;
  }
  const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
  const throttleKey = makeAuthThrottleKey(process.env.SESSION_SECRET!, ip, user.mobile);
  if (await isAuthRateLimited(throttleKey, user.id)) {
    res.status(429).json({ error: "Too many attempts. Wait up to 2 minutes before trying again." });
    return;
  }
  if (!(await bcrypt.compare(parsed.data.currentPin, user.pinHash))) {
    await recordFailedAuth(throttleKey, user.id);
    res.status(401).json({ error: "Current PIN is incorrect" });
    return;
  }
  const pinHash = await bcrypt.hash(parsed.data.newPin, 10);
  await db.transaction(async tx => {
    await tx.update(usersTable).set({ pinHash, pinUpgradeRequired: false }).where(eq(usersTable.id, user.id));
    await clearUserPinFailures(tx, user.id);
    await sessionStore.destroyOtherUserSessions(user.id, req.sessionID, (revokedUserId, currentSessionId) =>
      tx.execute(sql`DELETE FROM session
        WHERE sess->>'userId' = ${String(revokedUserId)}
          AND sid <> ${currentSessionId}`),
    );
  });
  res.json(ChangePinResponse.parse({
    message: "PIN changed. Other devices have been signed out; this device stays signed in.",
  }));
});

router.get("/auth/me", async (req, res) => {
  if (!req.session.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.session.userId)).limit(1);
  if (!user) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  res.json({
    id: user.id,
    mobile: user.mobile.startsWith("clerk:") || user.mobile.startsWith("supabase:")
      ? ""
      : user.mobile,
  });
});

export default router;
