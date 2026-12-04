import { useEffect } from "react";
import { useGetMe, useGetDueReminders, getGetMeQueryKey, getGetDueRemindersQueryKey } from "@workspace/api-client-react";
import { useI18n } from "@/i18n";
import { notifyDueReminders, type DueReminder } from "@/lib/reminder-notifications";

/** Mount within the authenticated app shell to surface browser notices while the app is open. */
export default function ReminderObserver() {
  const { t, lang } = useI18n();
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const due = useGetDueReminders({ query: { enabled: !!me.data, queryKey: getGetDueRemindersQueryKey(), refetchInterval: 60_000 } });
  useEffect(() => {
    if (!me.data || !due.data) return;
    const date = new Date().toLocaleDateString("en-CA");
    const reminders: DueReminder[] = [
      ...(due.data.dailyReminderDue ? due.data.missingEntryStores.map(store => ({ id: `entry-${store.id}`, date, title: t("Daily entry reminder"), message: t("No entry recorded today for {name}.", { name: store.name }) })) : []),
      ...due.data.recurringExpensesDue.map(expense => ({ id: `expense-${expense.id}`, date, title: t("Recurring expense due"), message: t("{name} is due today.", { name: expense.name }) })),
    ];
    notifyDueReminders(me.data.id, reminders);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data?.id, due.data, lang]);
  return null;
}