export interface DueReminder {
  id: string | number;
  date: string;
  title: string;
  message: string;
}

/** Browser notifications are optional; reminders remain visible in the app if unavailable. */
export async function requestReminderPermission(): Promise<NotificationPermission> {
  if (!("Notification" in window)) {
    throw new Error("This browser does not support notifications.");
  }
  return Notification.requestPermission();
}

/** Show each due reminder at most once per signed-in account and calendar day. */
export function notifyDueReminders(accountId: number, reminders: DueReminder[]): void {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  for (const reminder of reminders) {
    const key = `cash-chatter:notification:${accountId}:${reminder.id}:${reminder.date}`;
    try {
      if (localStorage.getItem(key)) continue;
      new Notification(reminder.title, { body: reminder.message, tag: key });
      localStorage.setItem(key, "shown");
    } catch {
      // The in-app reminders are still available if the browser blocks delivery.
    }
  }
}