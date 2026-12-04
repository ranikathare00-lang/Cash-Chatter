import { and, eq, lt, sql } from "drizzle-orm";
import { db, authPinAttemptsTable, authThrottlesTable } from "@workspace/db";
import {
  ACCOUNT_PIN_FAILURE_LIMIT,
  ACCOUNT_PIN_LOCKOUT_MS,
  AUTH_FAILURE_WINDOW_MS,
  effectiveAccountPinLockUntil,
  isCounterLimited,
  SHARED_AUTH_FAILURE_LIMIT,
  SHARED_AUTH_FAILURE_WINDOW_MS,
} from "./authRatePolicy";
export { makeAuthThrottleKey } from "./authRatePolicy";

export async function isAuthRateLimited(key: string, userId?: number): Promise<boolean> {
  const now = new Date();
  const [shared] = await db.select().from(authThrottlesTable)
    .where(eq(authThrottlesTable.key, key)).limit(1);
  if (shared && isCounterLimited(shared.attemptCount, shared.windowStartedAt, now, SHARED_AUTH_FAILURE_LIMIT)) {
    return true;
  }
  if (userId !== undefined) {
    const [account] = await db.select().from(authPinAttemptsTable)
      .where(eq(authPinAttemptsTable.userId, userId)).limit(1);
    if (!account) return false;
    const effectiveLockUntil = effectiveAccountPinLockUntil(account.lockedUntil, now);
    if (!effectiveLockUntil) return false;
    if (effectiveLockUntil.getTime() !== account.lockedUntil?.getTime()) {
      await db.update(authPinAttemptsTable).set({ lockedUntil: effectiveLockUntil })
        .where(and(
          eq(authPinAttemptsTable.userId, userId),
          eq(authPinAttemptsTable.lockedUntil, account.lockedUntil!),
        ));
    }
    return true;
  }
  return false;
}

export async function recordFailedAuth(key: string, userId?: number): Promise<void> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - AUTH_FAILURE_WINDOW_MS);
  const sharedCutoff = new Date(now.getTime() - SHARED_AUTH_FAILURE_WINDOW_MS);
  await db.transaction(async tx => {
    const expiredSharedWindow = sql`${authThrottlesTable.windowStartedAt} <= ${sharedCutoff}`;
    await tx.insert(authThrottlesTable).values({
      key, attemptCount: 1, windowStartedAt: now, updatedAt: now,
    }).onConflictDoUpdate({
      target: authThrottlesTable.key,
      set: {
        attemptCount: sql`CASE WHEN ${expiredSharedWindow} THEN 1 ELSE ${authThrottlesTable.attemptCount} + 1 END`,
        windowStartedAt: sql`CASE WHEN ${expiredSharedWindow} THEN ${now} ELSE ${authThrottlesTable.windowStartedAt} END`,
        updatedAt: now,
      },
    });

    if (userId !== undefined) {
      const expiredAccountWindow = sql`${authPinAttemptsTable.windowStartedAt} <= ${cutoff}`;
      await tx.insert(authPinAttemptsTable).values({
        userId, attemptCount: 1, windowStartedAt: now, lockedUntil: null,
      }).onConflictDoUpdate({
        target: authPinAttemptsTable.userId,
        set: {
          attemptCount: sql`CASE WHEN ${expiredAccountWindow} THEN 1 ELSE ${authPinAttemptsTable.attemptCount} + 1 END`,
          windowStartedAt: sql`CASE WHEN ${expiredAccountWindow} THEN ${now} ELSE ${authPinAttemptsTable.windowStartedAt} END`,
          lockedUntil: sql`CASE WHEN ${expiredAccountWindow} THEN NULL ELSE ${authPinAttemptsTable.lockedUntil} END`,
        },
      });
      const [account] = await tx.select().from(authPinAttemptsTable)
        .where(eq(authPinAttemptsTable.userId, userId)).for("update").limit(1);
      if (account && account.attemptCount >= ACCOUNT_PIN_FAILURE_LIMIT &&
        (account.lockedUntil == null || account.lockedUntil.getTime() <= now.getTime())) {
        await tx.update(authPinAttemptsTable).set({
          lockedUntil: new Date(now.getTime() + ACCOUNT_PIN_LOCKOUT_MS),
        }).where(eq(authPinAttemptsTable.userId, userId));
      }
    }

    // Bound table growth while preserving active throttle windows.
    await tx.delete(authThrottlesTable)
      .where(lt(authThrottlesTable.windowStartedAt, new Date(now.getTime() - 24 * AUTH_FAILURE_WINDOW_MS)));
  });
}

export async function clearUserPinFailures(tx: any, userId: number): Promise<void> {
  const now = new Date();
  await tx.update(authPinAttemptsTable).set({
    attemptCount: 0, windowStartedAt: now, lockedUntil: null,
  }).where(eq(authPinAttemptsTable.userId, userId));
}