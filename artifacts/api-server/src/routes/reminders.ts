import { Router } from "express";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, entriesTable, storesTable, reminderPreferencesTable, recurringExpensesTable } from "@workspace/db";
import {
  GetReminderPreferencesResponse, UpdateReminderPreferencesBody, UpdateReminderPreferencesResponse,
  GetDueRemindersResponse,
} from "@workspace/api-zod";
import { isMonthlyExpenseDue } from "../lib/reminderDates";

const router = Router();
function auth(req: any, res: any): number | null {
  if (!req.session?.userId) { res.status(401).json({ error: "Not authenticated" }); return null; }
  return req.session.userId as number;
}
function prefJson(row?: typeof reminderPreferencesTable.$inferSelect) {
  return { enabled: row?.enabled ?? true, reminderTime: row?.reminderTime ?? "20:00", timeZone: row?.timeZone ?? "Asia/Kolkata" };
}
function localParts(timeZone: string): { date: string; hour: number; minute: number; day: number; year: number; month: number } {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const value = (key: string) => parts.find(part => part.type === key)?.value ?? "00";
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    hour: Number(value("hour")),
    minute: Number(value("minute")),
    day: Number(value("day")),
    year: Number(value("year")),
    month: Number(value("month")),
  };
}

router.get("/reminders/preferences", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const [preference] = await db.select().from(reminderPreferencesTable).where(eq(reminderPreferencesTable.userId, userId)).limit(1);
  res.json(GetReminderPreferencesResponse.parse(prefJson(preference)));
});

router.put("/reminders/preferences", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const parsed = UpdateReminderPreferencesBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: parsed.data.timeZone });
  } catch {
    res.status(400).json({ error: "Invalid IANA timezone" }); return;
  }
  const [existing] = await db.select().from(reminderPreferencesTable).where(eq(reminderPreferencesTable.userId, userId)).limit(1);
  const [saved] = existing
    ? await db.update(reminderPreferencesTable).set(parsed.data).where(eq(reminderPreferencesTable.userId, userId)).returning()
    : await db.insert(reminderPreferencesTable).values({ userId, ...parsed.data }).returning();
  res.json(UpdateReminderPreferencesResponse.parse(prefJson(saved)));
});

router.get("/reminders/due", async (req, res): Promise<void> => {
  const userId = auth(req, res); if (!userId) return;
  const [preference] = await db.select().from(reminderPreferencesTable).where(eq(reminderPreferencesTable.userId, userId)).limit(1);
  const pref = prefJson(preference);
  let local: ReturnType<typeof localParts>;
  try { local = localParts(pref.timeZone); } catch { res.status(500).json({ error: "Configured reminder timezone is invalid" }); return; }
  const stores = await db.select().from(storesTable)
    .where(and(eq(storesTable.userId, userId), isNull(storesTable.archivedAt)));
  const storeIds = stores.map(store => store.id);
  const todayEntries = storeIds.length
    ? await db.select({ storeId: entriesTable.storeId }).from(entriesTable)
      .where(and(inArray(entriesTable.storeId, storeIds), eq(entriesTable.date, local.date)))
    : [];
  const storesWithEntry = new Set(todayEntries.map(entry => entry.storeId));
  const missing = stores.filter(store => !storesWithEntry.has(store.id)).map(store => ({
    ...store, openingBalance: Number(store.openingBalance),
    createdAt: store.createdAt.toISOString(), archived: store.archivedAt !== null,
  }));
  const recurring = storeIds.length
    ? await db.select().from(recurringExpensesTable)
      .where(and(inArray(recurringExpensesTable.storeId, storeIds), eq(recurringExpensesTable.active, true)))
    : [];
  const due = recurring.filter(expense =>
    isMonthlyExpenseDue(expense.dueDay, local.year, local.month, local.day),
  ).map(expense => ({ ...expense, amount: Number(expense.amount) }));
  const [hour, minute] = pref.reminderTime.split(":").map(Number);
  const dailyReminderDue = pref.enabled && missing.length > 0 &&
    (local.hour > hour || (local.hour === hour && local.minute >= minute));
  res.json(GetDueRemindersResponse.parse({
    dailyReminderDue,
    missingEntryStores: missing,
    recurringExpensesDue: due,
  }));
});

export default router;