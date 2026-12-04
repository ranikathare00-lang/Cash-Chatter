import { createHash, timingSafeEqual } from "node:crypto";

export function matchesDailyReminderCronSecret(
  received: string | undefined,
  expected: string,
): boolean {
  if (!received || expected.length < 32) return false;
  const suppliedBytes = Buffer.from(received, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return suppliedBytes.length === expectedBytes.length &&
    timingSafeEqual(suppliedBytes, expectedBytes);
}

export function getReminderLocalTime(now: Date, timeZone: string): {
  date: string;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (key: string) => parts.find(part => part.type === key)?.value ?? "00";
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    hour: Number(value("hour")),
    minute: Number(value("minute")),
  };
}

export function isReminderTimeDue(
  local: { hour: number; minute: number },
  reminderTime: string,
): boolean {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) return false;
  const [hour, minute] = reminderTime.split(":").map(Number);
  const minutesSinceMidnight = local.hour * 60 + local.minute;
  const reminderMinute = hour * 60 + minute;
  return minutesSinceMidnight >= reminderMinute && minutesSinceMidnight < reminderMinute + 5;
}

export function dailyReminderLockKey(userId: number, storeId: number, localDate: string): bigint {
  const digest = createHash("sha256")
    .update(`${userId}\0${storeId}\0${localDate}`)
    .digest("hex")
    .slice(0, 15);
  return BigInt(`0x${digest}`);
}
