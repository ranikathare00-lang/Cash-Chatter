import { and, inArray, lt, sql } from "drizzle-orm";
import { authThrottlesTable, db } from "@workspace/db";
import {
  FEEDBACK_RATE_WINDOW_MS,
  isFeedbackRateLimited,
  makeFeedbackThrottleKeys,
} from "./feedbackRatePolicy";
export {
  FEEDBACK_IP_LIMIT,
  FEEDBACK_RATE_WINDOW_MS,
  FEEDBACK_USER_LIMIT,
  isFeedbackRateLimited,
  makeFeedbackThrottleKeys,
} from "./feedbackRatePolicy";

/**
 * Atomically reserves both shared throttle counters. Sorted upserts acquire
 * row locks consistently across requests sharing either key.
 */
export async function reserveFeedbackAttempt(secret: string, userId: number, ip: string): Promise<boolean> {
  if (!secret) throw new Error("Feedback rate limiting is unavailable");

  const now = new Date();
  const cutoff = new Date(now.getTime() - FEEDBACK_RATE_WINDOW_MS);
  const [userKey, ipKey] = makeFeedbackThrottleKeys(secret, userId, ip);
  const keys = [userKey, ipKey].sort();

  return db.transaction(async tx => {
    for (const key of keys) {
      const expiredWindow = sql`${authThrottlesTable.windowStartedAt} <= ${cutoff}`;
      await tx.insert(authThrottlesTable).values({
        key,
        attemptCount: 1,
        windowStartedAt: now,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: authThrottlesTable.key,
        set: {
          attemptCount: sql`CASE WHEN ${expiredWindow} THEN 1 ELSE ${authThrottlesTable.attemptCount} + 1 END`,
          windowStartedAt: sql`CASE WHEN ${expiredWindow} THEN ${now} ELSE ${authThrottlesTable.windowStartedAt} END`,
          updatedAt: now,
        },
      });
    }

    const rows = await tx.select()
      .from(authThrottlesTable)
      .where(inArray(authThrottlesTable.key, keys))
      .orderBy(authThrottlesTable.key)
      .for("update");
    const counters = new Map(rows.map(row => [row.key, row.attemptCount]));
    const limited = isFeedbackRateLimited(counters.get(userKey) ?? 0, counters.get(ipKey) ?? 0);

    // Keep cleanup limited to at most 500 expired rows from the feedback namespace.
    const staleKeys = tx.select({ key: authThrottlesTable.key })
      .from(authThrottlesTable)
      .where(and(
        sql`${authThrottlesTable.key} LIKE 'feedback:%'`,
        lt(authThrottlesTable.windowStartedAt, cutoff),
      ))
      .orderBy(authThrottlesTable.windowStartedAt)
      .limit(500);
    await tx.delete(authThrottlesTable).where(inArray(authThrottlesTable.key, staleKeys));

    return !limited;
  });
}