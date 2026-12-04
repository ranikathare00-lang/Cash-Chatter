import { Router } from "express";
import { and, eq, isNull, lte, or } from "drizzle-orm";
import { sql } from "drizzle-orm";
import {
  categoriesTable,
  db,
  entriesTable,
  reminderPreferencesTable,
  storesTable,
  usersTable,
} from "@workspace/db";
import { RunDailyRemindersCronResponse } from "@workspace/api-zod";
import { buildBusinessReport, type Row } from "../lib/businessAccounting";
import {
  type DailySummary,
  sendDailyReminderEmail,
} from "../lib/dailyReminderEmail";
import { createEmailProxy } from "../lib/emailTransport";
import { getTrustedApiOrigins } from "../lib/apiSecurity";
import {
  getReminderLocalTime,
  isReminderTimeDue,
  matchesDailyReminderCronSecret,
  dailyReminderLockKey,
} from "../lib/dailyReminderPolicy";

const router = Router();

function responseCounts(
  values: Partial<{
    checkedStores: number;
    sent: number;
    alreadySent: number;
    skippedNoVerifiedEmail: number;
    failed: number;
  }> = {},
) {
  return RunDailyRemindersCronResponse.parse({
    checkedStores: 0,
    sent: 0,
    alreadySent: 0,
    skippedNoVerifiedEmail: 0,
    failed: 0,
    ...values,
  });
}

function getAppUrl(): string | null {
  const origin = getTrustedApiOrigins(process.env)[0];
  if (!origin) return null;
  return new URL("/dashboard", origin).toString();
}

router.post("/cron/daily-reminders", async (req, res): Promise<void> => {
  const expectedSecret = process.env.DAILY_REMINDERS_CRON_SECRET;
  if (!expectedSecret || expectedSecret.length < 32) {
    req.log.error({ reason: "daily_reminder_cron_secret_missing" }, "Daily reminder cron is not configured");
    res.status(503).json(responseCounts({ failed: 1 }));
    return;
  }
  if (!matchesDailyReminderCronSecret(req.get("x-cron-secret"), expectedSecret)) {
    res.status(401).json({ error: "Invalid cron secret" });
    return;
  }

  const appUrl = getAppUrl();
  if (!appUrl) {
    req.log.error({ reason: "daily_reminder_app_origin_missing" }, "Daily reminder email link could not be created");
    res.status(503).json(responseCounts({ failed: 1 }));
    return;
  }

  const now = new Date();
  const candidates = await db.select({
    userId: usersTable.id,
    email: usersTable.email,
    emailVerifiedAt: usersTable.emailVerifiedAt,
    userPreferences: usersTable.preferences,
    storeId: storesTable.id,
    storeName: storesTable.name,
    openingBalance: storesTable.openingBalance,
    reminderEnabled: reminderPreferencesTable.enabled,
    reminderTime: reminderPreferencesTable.reminderTime,
    timeZone: reminderPreferencesTable.timeZone,
  })
    .from(storesTable)
    .innerJoin(usersTable, eq(usersTable.id, storesTable.userId))
    .leftJoin(reminderPreferencesTable, eq(reminderPreferencesTable.userId, usersTable.id))
    .where(and(
      isNull(storesTable.archivedAt),
      or(eq(reminderPreferencesTable.enabled, true), isNull(reminderPreferencesTable.enabled)),
    ));

  const gmailProxy = createEmailProxy();
  const totals = {
    checkedStores: 0,
    sent: 0,
    alreadySent: 0,
    skippedNoVerifiedEmail: 0,
    failed: 0,
  };

  for (const candidate of candidates) {
    if (candidate.reminderEnabled === false) continue;
    const reminderTime = candidate.reminderTime ?? "20:00";
    const timeZone = candidate.timeZone ?? "Asia/Kolkata";
    let local: ReturnType<typeof getReminderLocalTime>;
    try {
      local = getReminderLocalTime(now, timeZone);
    } catch {
      totals.failed += 1;
      req.log.warn({ storeId: candidate.storeId, reason: "invalid_reminder_timezone" }, "Daily reminder skipped");
      continue;
    }
    if (!isReminderTimeDue(local, reminderTime)) continue;
    totals.checkedStores += 1;

    const recipient = candidate.email?.trim().toLowerCase();
    if (!recipient || !candidate.emailVerifiedAt) {
      totals.skippedNoVerifiedEmail += 1;
      continue;
    }

    try {
      const result = await db.transaction(async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(${dailyReminderLockKey(candidate.userId, candidate.storeId, local.date)})`);
        const [todayEntry] = await tx.select({ id: entriesTable.id })
          .from(entriesTable)
          .where(and(eq(entriesTable.storeId, candidate.storeId), eq(entriesTable.date, local.date)))
          .limit(1);

        let summary: DailySummary | null = null;
        if (todayEntry) {
          const records = await tx.select().from(entriesTable)
            .where(and(eq(entriesTable.storeId, candidate.storeId), lte(entriesTable.date, local.date)));
          const categories = await tx.select({ id: categoriesTable.id, name: categoriesTable.name })
            .from(categoriesTable)
            .where(eq(categoriesTable.storeId, candidate.storeId));
          const currency: DailySummary["currency"] = candidate.userPreferences?.currency === "USD" ? "USD" : "INR";
          const report = buildBusinessReport(
            {
              id: candidate.storeId,
              name: candidate.storeName,
              openingBalance: candidate.openingBalance,
            },
            records,
            local.date,
            local.date,
            currency,
            new Map(categories.map(category => [category.id, category.name])),
          );
          const paymentTotals = {
            cashIn: 0, cashOut: 0,
            upiIn: 0, upiOut: 0,
            otherIn: 0, otherOut: 0,
          };
          for (const transaction of report.transactions as Row[]) {
            if (transaction.date !== local.date) continue;
            const method = String(transaction.paymentMethod ?? "").toLowerCase();
            const bucket = method === "cash" ? "cash" : method === "upi" || method === "bank/upi" ? "upi" : "other";
            const inKey = `${bucket}In` as keyof typeof paymentTotals;
            const outKey = `${bucket}Out` as keyof typeof paymentTotals;
            paymentTotals[inKey] += Number(transaction.moneyIn) || 0;
            paymentTotals[outKey] += Number(transaction.moneyOut) || 0;
          }
          summary = {
            currency,
            moneyIn: report.summary.moneyIn,
            expense: report.summary.expense,
            profit: report.summary.profit,
            ...paymentTotals,
          };
        }

        return sendDailyReminderEmail({
          userId: candidate.userId,
          storeId: candidate.storeId,
          recipient,
          storeName: candidate.storeName,
          localDate: local.date,
          appUrl,
          summary,
        }, gmailProxy);
      });
      if (result === "sent") totals.sent += 1;
      else totals.alreadySent += 1;
    } catch {
      totals.failed += 1;
      req.log.error({ storeId: candidate.storeId, localDate: local.date, reason: "email_delivery_failed" }, "Daily reminder could not be delivered");
    }
  }

  req.log.info({
    checkedStores: totals.checkedStores,
    sent: totals.sent,
    alreadySent: totals.alreadySent,
    skippedNoVerifiedEmail: totals.skippedNoVerifiedEmail,
    failed: totals.failed,
  }, "Daily reminder cron run completed");
  res.status(totals.failed > 0 ? 503 : 200).json(responseCounts(totals));
});

export default router;
