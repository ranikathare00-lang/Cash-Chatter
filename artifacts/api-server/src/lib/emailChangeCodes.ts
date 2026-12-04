import { timingSafeEqual } from "node:crypto";
import { and, eq, lt, ne, sql } from "drizzle-orm";
import { authEmailChangeCodesTable, db, usersTable } from "@workspace/db";
import {
  canSendRegistrationCode,
  REGISTRATION_CODE_ATTEMPT_LIMIT,
  REGISTRATION_CODE_SEND_WINDOW_MS,
  REGISTRATION_CODE_TTL_MS,
} from "./registrationCodePolicy";
import {
  digestEmailChangeCode,
  generateEmailChangeCode,
} from "./accountEmailChangeCrypto";

function safeDigestEqual(expectedHex: string, actualHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(actualHex, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function reserveEmailChangeCode(
  userId: number,
  email: string,
  codeHash: string,
): Promise<boolean> {
  const now = new Date();
  return db.transaction(async (tx) => {
    await tx
      .delete(authEmailChangeCodesTable)
      .where(lt(authEmailChangeCodesTable.expiresAt, now));
    const [inserted] = await tx
      .insert(authEmailChangeCodesTable)
      .values({
        userId,
        email,
        codeHash,
        expiresAt: new Date(now.getTime() + REGISTRATION_CODE_TTL_MS),
        attemptCount: 0,
        sendCount: 1,
        sendWindowStartedAt: now,
        lastSentAt: now,
      })
      .onConflictDoNothing({ target: authEmailChangeCodesTable.userId })
      .returning({
        userId: authEmailChangeCodesTable.userId,
      });
    if (inserted) return true;

    const [existing] = await tx
      .select()
      .from(authEmailChangeCodesTable)
      .where(eq(authEmailChangeCodesTable.userId, userId))
      .for("update")
      .limit(1);
    if (
      !existing ||
      !canSendRegistrationCode(
        existing.sendCount,
        existing.sendWindowStartedAt,
        existing.lastSentAt,
        now,
      )
    ) {
      return false;
    }

    const windowExpired =
      now.getTime() - existing.sendWindowStartedAt.getTime() >=
      REGISTRATION_CODE_SEND_WINDOW_MS;
    await tx
      .update(authEmailChangeCodesTable)
      .set({
        email,
        codeHash,
        expiresAt: new Date(now.getTime() + REGISTRATION_CODE_TTL_MS),
        attemptCount: 0,
        sendCount: windowExpired ? 1 : existing.sendCount + 1,
        sendWindowStartedAt: windowExpired ? now : existing.sendWindowStartedAt,
        lastSentAt: now,
      })
      .where(eq(authEmailChangeCodesTable.userId, userId));
    return true;
  });
}

export async function discardEmailChangeCode(userId: number): Promise<void> {
  await db
    .delete(authEmailChangeCodesTable)
    .where(eq(authEmailChangeCodesTable.userId, userId));
}

export type EmailChangeCheck =
  | {
      kind: "changed";
      email: string;
      emailVerifiedAt: Date;
      oldEmail: string | null;
      oldEmailVerified: boolean;
    }
  | { kind: "incorrect" }
  | { kind: "expired" }
  | { kind: "throttled" }
  | { kind: "taken" }
  | { kind: "not-found" };

export async function verifyAndChangeAccountEmail(
  userId: number,
  email: string,
  code: string,
  secret: string,
): Promise<EmailChangeCheck> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .for("update")
      .limit(1);
    if (!user) return { kind: "not-found" };

    const [challenge] = await tx
      .select()
      .from(authEmailChangeCodesTable)
      .where(eq(authEmailChangeCodesTable.userId, userId))
      .for("update")
      .limit(1);
    if (!challenge) return { kind: "incorrect" };

    const matches =
      challenge.email === email &&
      safeDigestEqual(
        challenge.codeHash,
        digestEmailChangeCode(secret, userId, email, code),
      );
    if (challenge.expiresAt.getTime() <= Date.now()) {
      await tx
        .delete(authEmailChangeCodesTable)
        .where(eq(authEmailChangeCodesTable.userId, userId));
      return { kind: "expired" };
    }
    if (challenge.attemptCount >= REGISTRATION_CODE_ATTEMPT_LIMIT) {
      return { kind: "throttled" };
    }
    if (!matches) {
      const nextAttempts = challenge.attemptCount + 1;
      await tx
        .update(authEmailChangeCodesTable)
        .set({ attemptCount: nextAttempts })
        .where(eq(authEmailChangeCodesTable.userId, userId));
      return nextAttempts >= REGISTRATION_CODE_ATTEMPT_LIMIT
        ? { kind: "throttled" }
        : { kind: "incorrect" };
    }

    const [otherAccount] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(
        and(
          sql`lower(${usersTable.email}) = ${email}`,
          ne(usersTable.id, userId),
        ),
      )
      .limit(1);
    if (otherAccount) {
      await tx
        .delete(authEmailChangeCodesTable)
        .where(eq(authEmailChangeCodesTable.userId, userId));
      return { kind: "taken" };
    }

    const emailVerifiedAt = new Date();
    await tx
      .update(usersTable)
      .set({
        email,
        emailVerifiedAt,
      })
      .where(eq(usersTable.id, userId));
    await tx
      .delete(authEmailChangeCodesTable)
      .where(eq(authEmailChangeCodesTable.userId, userId));
    return {
      kind: "changed",
      email,
      emailVerifiedAt,
      oldEmail: user.email,
      oldEmailVerified: user.emailVerifiedAt !== null,
    };
  });
}
