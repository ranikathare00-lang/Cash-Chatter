import { timingSafeEqual } from "node:crypto";
import { and, eq, lte } from "drizzle-orm";
import bcrypt from "bcryptjs";
import {
  authRegistrationEmailCodesTable,
  db,
  usersTable,
} from "@workspace/db";
import {
  canSendRegistrationCode,
  classifyRegistrationCodeAttempt,
  digestRegistrationCode,
  registrationCodeSendDecision,
  REGISTRATION_CODE_ATTEMPT_LIMIT,
  REGISTRATION_CODE_SEND_LIMIT,
  REGISTRATION_CODE_SEND_WINDOW_MS,
  REGISTRATION_CODE_TTL_MS,
  registrationCodeCleanupCutoff,
} from "./registrationCodePolicy";

export {
  canSendRegistrationCode,
  classifyRegistrationCodeAttempt,
  digestRegistrationCode,
  generateRegistrationCode,
  registrationCodeSendDecision,
  REGISTRATION_CODE_ATTEMPT_LIMIT,
  REGISTRATION_CODE_SEND_COOLDOWN_MS,
  REGISTRATION_CODE_SEND_LIMIT,
  REGISTRATION_CODE_SEND_WINDOW_MS,
  REGISTRATION_CODE_TTL_MS,
  registrationCodeCleanupCutoff,
} from "./registrationCodePolicy";

export type RegistrationCodeCheck =
  | { kind: "created"; userId: number }
  | { kind: "incorrect" }
  | { kind: "expired" }
  | { kind: "throttled" }
  | { kind: "exists" };

export type RegistrationCodeReservation =
  | "reserved"
  | "cooldown"
  | "limit"
  | "missing"
  | "email_mismatch";

function safeDigestEqual(expectedHex: string, actualHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(actualHex, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function reserveRegistrationCode(
  mobile: string,
  email: string,
  codeHash: string,
  requireExisting = false,
): Promise<RegistrationCodeReservation> {
  const now = new Date();
  return db.transaction(async tx => {
    await tx.delete(authRegistrationEmailCodesTable)
      .where(and(
        lte(authRegistrationEmailCodesTable.expiresAt, now),
        lte(
          authRegistrationEmailCodesTable.sendWindowStartedAt,
          registrationCodeCleanupCutoff(now),
        ),
      ));

    let [existing] = await tx.select().from(authRegistrationEmailCodesTable)
      .where(eq(authRegistrationEmailCodesTable.mobile, mobile))
      .for("update")
      .limit(1);
    if (!existing) {
      if (requireExisting) return "missing";
      const [newRow] = await tx.insert(authRegistrationEmailCodesTable).values({
        mobile,
        email,
        codeHash,
        expiresAt: new Date(now.getTime() + REGISTRATION_CODE_TTL_MS),
        attemptCount: 0,
        sendCount: 1,
        sendWindowStartedAt: now,
        lastSentAt: now,
      }).onConflictDoNothing({ target: authRegistrationEmailCodesTable.mobile }).returning({
        mobile: authRegistrationEmailCodesTable.mobile,
      });
      if (newRow) return "reserved";
      [existing] = await tx.select().from(authRegistrationEmailCodesTable)
        .where(eq(authRegistrationEmailCodesTable.mobile, mobile))
        .for("update")
        .limit(1);
      if (!existing) return "missing";
    }

    if (requireExisting && existing.email !== email) return "email_mismatch";

    const decision = registrationCodeSendDecision(
      existing.sendCount, existing.sendWindowStartedAt, existing.lastSentAt, now,
    );
    if (decision !== "allowed") return decision;
    const windowExpired = now.getTime() - existing.sendWindowStartedAt.getTime() >= REGISTRATION_CODE_SEND_WINDOW_MS;

    await tx.update(authRegistrationEmailCodesTable).set({
      email,
      codeHash,
      expiresAt: new Date(now.getTime() + REGISTRATION_CODE_TTL_MS),
      attemptCount: 0,
      sendCount: windowExpired ? 1 : existing.sendCount + 1,
      sendWindowStartedAt: windowExpired ? now : existing.sendWindowStartedAt,
      lastSentAt: now,
    }).where(eq(authRegistrationEmailCodesTable.mobile, mobile));
    return "reserved";
  });
}

export async function discardRegistrationCode(mobile: string): Promise<void> {
  await db.delete(authRegistrationEmailCodesTable)
    .where(eq(authRegistrationEmailCodesTable.mobile, mobile));
}

export async function verifyRegistrationCodeAndCreateUser(
  mobile: string,
  email: string,
  code: string,
  pin: string,
  secret: string,
): Promise<RegistrationCodeCheck> {
  return db.transaction(async tx => {
    const [challenge] = await tx.select().from(authRegistrationEmailCodesTable)
      .where(eq(authRegistrationEmailCodesTable.mobile, mobile))
      .for("update")
      .limit(1);
    if (!challenge) return { kind: "incorrect" };

    const now = new Date();
    const suppliedHash = digestRegistrationCode(secret, mobile, email, code);
    const matches = challenge.email === email && safeDigestEqual(challenge.codeHash, suppliedHash);
    const check = classifyRegistrationCodeAttempt(
      challenge.expiresAt, challenge.attemptCount, matches, now,
    );
    if (check === "expired") {
      return { kind: "expired" };
    }
    if (check === "throttled" && !matches) {
      const nextAttempts = challenge.attemptCount + 1;
      await tx.update(authRegistrationEmailCodesTable).set({ attemptCount: nextAttempts })
        .where(eq(authRegistrationEmailCodesTable.mobile, mobile));
      return { kind: "throttled" };
    }
    if (check === "throttled") return { kind: "throttled" };
    if (check === "incorrect") {
      await tx.update(authRegistrationEmailCodesTable).set({
        attemptCount: challenge.attemptCount + 1,
      }).where(eq(authRegistrationEmailCodesTable.mobile, mobile));
      return { kind: "incorrect" };
    }

    const pinHash = await bcrypt.hash(pin, 10);
    const [user] = await tx.insert(usersTable).values({
      mobile,
      pinHash,
      email,
      emailVerifiedAt: now,
      pinUpgradeRequired: false,
    }).onConflictDoNothing({ target: usersTable.mobile }).returning({ id: usersTable.id });
    await tx.delete(authRegistrationEmailCodesTable)
      .where(and(
        eq(authRegistrationEmailCodesTable.mobile, mobile),
        eq(authRegistrationEmailCodesTable.email, email),
      ));
    return user ? { kind: "created", userId: user.id } : { kind: "exists" };
  });
}

