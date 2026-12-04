import { and, eq, lte, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import {
  authPinRecoveryCodesTable,
  db,
  usersTable,
} from "@workspace/db";
import { clearUserPinFailures } from "./authRateLimit";
import {
  classifyPinRecoveryAttempt,
  digestPinRecoveryCode,
  matchesPinRecoveryDigest,
  pinRecoverySendDecision,
  PIN_RECOVERY_CODE_ATTEMPT_LIMIT,
  PIN_RECOVERY_CODE_SEND_WINDOW_MS,
  PIN_RECOVERY_CODE_TTL_MS,
} from "./pinRecoveryPolicy";

export type PinRecoveryReservation = "reserved" | "cooldown" | "limit" | "ineligible";
export type PinRecoveryResult =
  | { kind: "reset"; userId: number; mobile: string; email: string; pinHash: string }
  | { kind: "incorrect" | "expired" | "throttled" };

function normalizeEmail(email: string | null): string | null {
  return email?.trim().toLowerCase() || null;
}

export async function reservePinRecoveryCode(
  userId: number,
  mobile: string,
  email: string,
  codeHash: string,
): Promise<PinRecoveryReservation> {
  const now = new Date();
  const normalizedEmail = email.trim().toLowerCase();
  return db.transaction(async tx => {
    const [user] = await tx.select({
      mobile: usersTable.mobile,
      email: usersTable.email,
      emailVerifiedAt: usersTable.emailVerifiedAt,
    }).from(usersTable).where(eq(usersTable.id, userId)).for("update").limit(1);
    if (
      !user ||
      user.mobile !== mobile ||
      user.emailVerifiedAt === null ||
      normalizeEmail(user.email) !== normalizedEmail
    ) {
      return "ineligible";
    }

    await tx.delete(authPinRecoveryCodesTable).where(and(
      eq(authPinRecoveryCodesTable.userId, userId),
      lte(authPinRecoveryCodesTable.expiresAt, now),
      lte(
        authPinRecoveryCodesTable.sendWindowStartedAt,
        new Date(now.getTime() - PIN_RECOVERY_CODE_SEND_WINDOW_MS),
      ),
    ));
    let [challenge] = await tx.select().from(authPinRecoveryCodesTable)
      .where(eq(authPinRecoveryCodesTable.userId, userId))
      .for("update")
      .limit(1);

    if (!challenge) {
      const [created] = await tx.insert(authPinRecoveryCodesTable).values({
        userId,
        email: normalizedEmail,
        codeHash,
        expiresAt: new Date(now.getTime() + PIN_RECOVERY_CODE_TTL_MS),
        attemptCount: 0,
        sendCount: 1,
        sendWindowStartedAt: now,
        lastSentAt: now,
      }).onConflictDoNothing({ target: authPinRecoveryCodesTable.userId })
        .returning({ userId: authPinRecoveryCodesTable.userId });
      if (created) return "reserved";
      [challenge] = await tx.select().from(authPinRecoveryCodesTable)
        .where(eq(authPinRecoveryCodesTable.userId, userId))
        .for("update")
        .limit(1);
      if (!challenge) return "ineligible";
    }

    const decision = pinRecoverySendDecision(
      challenge.sendCount,
      challenge.sendWindowStartedAt,
      challenge.lastSentAt,
      now,
    );
    if (decision !== "allowed") return decision;
    const windowExpired =
      now.getTime() - challenge.sendWindowStartedAt.getTime() >= PIN_RECOVERY_CODE_SEND_WINDOW_MS;
    await tx.update(authPinRecoveryCodesTable).set({
      email: normalizedEmail,
      codeHash,
      expiresAt: new Date(now.getTime() + PIN_RECOVERY_CODE_TTL_MS),
      attemptCount: 0,
      sendCount: windowExpired ? 1 : challenge.sendCount + 1,
      sendWindowStartedAt: windowExpired ? now : challenge.sendWindowStartedAt,
      lastSentAt: now,
    }).where(eq(authPinRecoveryCodesTable.userId, userId));
    return "reserved";
  });
}

export async function completePinRecovery(
  mobile: string,
  code: string,
  newPin: string,
  secret: string,
): Promise<PinRecoveryResult> {
  return db.transaction(async tx => {
    const [user] = await tx.select({
      id: usersTable.id,
      mobile: usersTable.mobile,
      email: usersTable.email,
      emailVerifiedAt: usersTable.emailVerifiedAt,
    }).from(usersTable)
      .where(eq(usersTable.mobile, mobile))
      .for("update")
      .limit(1);
    if (!user) return { kind: "incorrect" };

    const [challenge] = await tx.select().from(authPinRecoveryCodesTable)
      .where(eq(authPinRecoveryCodesTable.userId, user.id))
      .for("update")
      .limit(1);
    if (!challenge) return { kind: "incorrect" };

    const now = new Date();
    const verifiedEmail = normalizeEmail(user.email);
    if (
      user.emailVerifiedAt === null ||
      verifiedEmail === null ||
      verifiedEmail !== challenge.email
    ) {
      return { kind: "incorrect" };
    }

    const suppliedHash = createRecoveryDigest(secret, user.id, mobile, challenge.email, code);
    const matches = matchesPinRecoveryDigest(challenge.codeHash, suppliedHash);
    const check = classifyPinRecoveryAttempt(challenge.expiresAt, challenge.attemptCount, matches, now);
    if (check === "expired") {
      return { kind: "expired" };
    }
    if (check === "throttled") {
      if (!matches && challenge.attemptCount < PIN_RECOVERY_CODE_ATTEMPT_LIMIT) {
        await tx.update(authPinRecoveryCodesTable).set({
          attemptCount: challenge.attemptCount + 1,
        }).where(eq(authPinRecoveryCodesTable.userId, user.id));
      }
      return { kind: "throttled" };
    }
    if (check === "incorrect") {
      await tx.update(authPinRecoveryCodesTable).set({
        attemptCount: challenge.attemptCount + 1,
      }).where(eq(authPinRecoveryCodesTable.userId, user.id));
      return { kind: "incorrect" };
    }

    const pinHash = await bcrypt.hash(newPin, 10);
    await tx.update(usersTable).set({
      pinHash,
      pinUpgradeRequired: false,
    }).where(eq(usersTable.id, user.id));
    await clearUserPinFailures(tx, user.id);
    await tx.execute(sql`DELETE FROM session WHERE sess->>'userId' = ${String(user.id)}`);
    await tx.delete(authPinRecoveryCodesTable)
      .where(eq(authPinRecoveryCodesTable.userId, user.id));
    return { kind: "reset", userId: user.id, mobile: user.mobile, email: verifiedEmail, pinHash };
  });
}

function createRecoveryDigest(
  secret: string,
  userId: number,
  mobile: string,
  email: string,
  code: string,
): string {
  // The policy helper is also used by challenge issuance, keeping both sides
  // bound to the same user, mobile number, and currently verified email.
  return digestPinRecoveryCode(secret, userId, mobile, email, code);
}

export async function resetPinWithLinkedIdentity(
  userId: number,
  newPin: string,
): Promise<{ email: string | null } | false> {
  const pinHash = await bcrypt.hash(newPin, 10);
  return db.transaction(async tx => {
    const [updated] = await tx.update(usersTable).set({
      pinHash,
      pinUpgradeRequired: false,
    }).where(eq(usersTable.id, userId)).returning({
      email: usersTable.email,
      emailVerifiedAt: usersTable.emailVerifiedAt,
    });
    if (!updated) return false;
    await clearUserPinFailures(tx, userId);
    await tx.execute(sql`DELETE FROM session WHERE sess->>'userId' = ${String(userId)}`);
    await tx.delete(authPinRecoveryCodesTable)
      .where(eq(authPinRecoveryCodesTable.userId, userId));
    return {
      email: updated.emailVerifiedAt ? normalizeEmail(updated.email) : null,
    };
  });
}
