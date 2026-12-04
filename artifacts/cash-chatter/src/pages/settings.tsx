import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, LifeBuoy, ArrowLeft, ImagePlus, Plus, Trash2, Store as StoreIcon } from "lucide-react";
import { useUpload } from "@workspace/object-storage-web";
import {
  useGetMe, useListStores, useUpdateStoreSettings, useListCategories, useCreateCategory,
  useGetReminderPreferences, useUpdateReminderPreferences, useGetDueReminders,
  useListRecurringExpenses, useCreateRecurringExpense, useDeleteRecurringExpense,
  getGetMeQueryKey, getListStoresQueryKey, getListCategoriesQueryKey,
  getGetReminderPreferencesQueryKey, getGetDueRemindersQueryKey, getListRecurringExpensesQueryKey,
} from "@workspace/api-client-react";
import { requestReminderPermission, notifyDueReminders, type DueReminder } from "@/lib/reminder-notifications";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FinanceAndSecurity } from "@/components/settings/FinanceAndSecurity";
import { AccountEmailSettings } from "@/components/settings/AccountEmailSettings";
import { BusinessPreferences } from "@/components/settings/BusinessPreferences";
import { useI18n } from "@/i18n";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";

const resolvedLogo = (path: string | null | undefined) => path?.startsWith("/objects/") ? `/api/storage${path}` : path || undefined;
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export default function Settings() {
  const { t, currency: money } = useI18n();
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const [storeId, setStoreId] = useState<number>(() => getSelectedStoreId() ?? 0);
  const [address, setAddress] = useState("");
  const [contact, setContact] = useState("");
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [category, setCategory] = useState("");
  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseDay, setExpenseDay] = useState("1");
  const [enabled, setEnabled] = useState(false);
  const [reminderTime, setReminderTime] = useState("20:00");
  const [timeZone, setTimeZone] = useState(localZone);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [permission, setPermission] = useState(() => typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  const stores = useListStores({ query: { enabled: !!me.data, queryKey: getListStoresQueryKey() } });
  useEffect(() => {
    if (stores.data?.length && !stores.data.some(store => store.id === storeId)) { setStoreId(stores.data[0].id); setSelectedStoreId(stores.data[0].id); }
  }, [stores.data, storeId]);
  const store = stores.data?.find(item => item.id === storeId);
  useEffect(() => { setAddress(store?.address ?? ""); setContact(store?.contact ?? ""); setLogoPath(store?.logoPath ?? null); }, [store?.id, store?.address, store?.contact, store?.logoPath]);
  const categories = useListCategories(storeId, { query: { enabled: !!me.data && !!storeId, queryKey: getListCategoriesQueryKey(storeId) } });
  const expenses = useListRecurringExpenses(storeId, { query: { enabled: !!me.data && !!storeId, queryKey: getListRecurringExpensesQueryKey(storeId) } });
  const prefs = useGetReminderPreferences({ query: { enabled: !!me.data, queryKey: getGetReminderPreferencesQueryKey() } });
  useEffect(() => { if (prefs.data) { setEnabled(prefs.data.enabled); setReminderTime(prefs.data.reminderTime); setTimeZone(prefs.data.timeZone); } }, [prefs.data]);
  const due = useGetDueReminders({ query: { enabled: !!me.data, queryKey: getGetDueRemindersQueryKey(), refetchInterval: 60_000 } });
  const updateStore = useUpdateStoreSettings();
  const createCategory = useCreateCategory();
  const updatePrefs = useUpdateReminderPreferences();
  const createExpense = useCreateRecurringExpense();
  const deleteExpense = useDeleteRecurringExpense();
  const upload = useUpload();
  const fail = (text: string) => { setError(text); setMessage(""); };
  const success = (text: string) => { setMessage(text); setError(""); };
  const saveStore = (event: FormEvent) => {
    event.preventDefault();
    updateStore.mutate({ storeId, data: { address: address.trim() || null, contact: contact.trim() || null, logoPath } }, {
      onSuccess: () => { client.invalidateQueries({ queryKey: getListStoresQueryKey() }); success(t("Store details saved.")); },
      onError: () => fail(t("Could not save store details.")),
    });
  };
  const addCategory = (event: FormEvent) => {
    event.preventDefault(); if (!category.trim()) return;
    createCategory.mutate({ storeId, data: { name: category.trim() } }, {
      onSuccess: () => { setCategory(""); client.invalidateQueries({ queryKey: getListCategoriesQueryKey(storeId) }); success(t("Category added.")); },
      onError: () => fail(t("Could not add category. It may already exist.")),
    });
  };
  const addExpense = (event: FormEvent) => {
    event.preventDefault();
    const amount = Number(expenseAmount), dueDay = Number(expenseDay);
    if (!expenseName.trim() || !Number.isFinite(amount) || amount < 0 || !Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) { fail(t("Enter an expense name, a non-negative amount, and a day from 1 to 31.")); return; }
    createExpense.mutate({ storeId, data: { name: expenseName.trim(), amount, dueDay } }, {
      onSuccess: () => { setExpenseName(""); setExpenseAmount(""); setExpenseDay("1"); client.invalidateQueries({ queryKey: getListRecurringExpensesQueryKey(storeId) }); client.invalidateQueries({queryKey:getGetDueRemindersQueryKey()}); success(t("Recurring expense added.")); },
      onError: () => fail(t("Could not add recurring expense.")),
    });
  };
  const saveReminder = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{2}:\d{2}$/.test(reminderTime) || !timeZone.trim()) { fail(t("Enter a valid reminder time and time zone.")); return; }
    updatePrefs.mutate({ data: { enabled, reminderTime, timeZone: timeZone.trim() } }, {
      onSuccess: () => { client.invalidateQueries({ queryKey: getGetReminderPreferencesQueryKey() }); client.invalidateQueries({queryKey:getGetDueRemindersQueryKey()}); success(t("Reminder preferences saved.")); },
      onError: () => fail(t("Could not save reminders. Check that your time zone is valid.")),
    });
  };
  useEffect(() => {
    if (!me.data || !due.data) return;
    const date = new Date().toLocaleDateString("en-CA");
    const reminders: DueReminder[] = [
      ...(due.data.dailyReminderDue ? due.data.missingEntryStores.map(item => ({ id: `entry-${item.id}`, date, title: t("Daily entry reminder"), message: t("No entry recorded today for {name}.", { name: item.name }) })) : []),
      ...due.data.recurringExpensesDue.map(item => ({ id: `expense-${item.id}`, date, title: t("Recurring expense due"), message: t("{name} is due today.", { name: item.name }) })),
    ];
    notifyDueReminders(me.data.id, reminders);
  }, [me.data?.id, due.data]);
  if (me.isLoading || (me.data && stores.isLoading)) return <div className="min-h-[100dvh] max-w-5xl mx-auto p-6 space-y-5"><div className="h-10 w-48 bg-secondary animate-pulse"/><div className="h-48 bg-secondary animate-pulse"/><div className="h-48 bg-secondary animate-pulse"/></div>;
  if (!me.data) return null;
  return <main className="min-h-[100dvh] bg-background px-4 py-8 sm:px-8 sm:py-12"><div className="mx-auto max-w-5xl">
    <button data-testid="button-back-cashbook" onClick={() => navigate("/cashbook")} className="inline-flex gap-2 items-center font-sans text-xs text-muted-foreground hover:text-foreground mb-9"><ArrowLeft size={15}/> {t("Cash Book").toUpperCase()}</button>
    <header className="border-b border-border pb-7 mb-7"><p className="font-sans text-[11px] uppercase tracking-[.22em] text-profit mb-3">{t("Workspace / preferences")}</p><h1 className="text-4xl sm:text-5xl font-semibold tracking-tight">{t("Settings")}<span className="text-profit">.</span></h1><p className="text-muted-foreground mt-3">{t("Your details, categories and gentle nudges.")}</p></header>
    {message && <p role="status" data-testid="status-settings-success" className="bg-profit/10 text-profit p-3 mb-5 text-sm">{message}</p>}
    {error && <p role="alert" data-testid="status-settings-error" className="bg-destructive/10 text-destructive p-3 mb-5 text-sm">{error}</p>}
    {stores.isError && <div className="border border-destructive/30 p-5 mb-5">{t("Could not load stores.")} <Button onClick={() => stores.refetch()} variant="outline">{t("Retry")}</Button></div>}
    <div className="flex flex-wrap gap-3 items-center mb-8"><label htmlFor="settings-store" className="font-sans text-xs uppercase tracking-wider">{t("Editing store")}</label><select id="settings-store" data-testid="select-settings-store" value={storeId} onChange={event => { const id = Number(event.target.value); setStoreId(id); setSelectedStoreId(id); setMessage(""); setError(""); }} className="border border-border bg-card text-foreground px-4 h-11 min-w-48">{stores.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
     <div className="mb-5"><FinanceAndSecurity userId={me.data.id} storeId={storeId} storeName={store?.name} openingBalance={store?.openingBalance} /></div>
     <div className="mb-5"><AccountEmailSettings /></div>
     <div className="mb-5"><BusinessPreferences /></div>
    <p className="mb-5 text-sm text-muted-foreground flex items-center gap-2"><LifeBuoy size={16} className="text-profit"/>{t("Support:")} <Link data-testid="link-settings-help" href="/help" className="underline text-profit">{t("Help & feedback")}</Link></p>
    <div className="grid lg:grid-cols-2 gap-5 items-start">
      <div className="space-y-5">
        <section className="bg-card border border-border p-5 sm:p-7"><div className="flex gap-3 items-center mb-2"><StoreIcon size={19} className="text-profit"/><h2 className="text-xl font-semibold">{t("Store identity")}</h2></div><p className="text-sm text-muted-foreground mb-6">{t("These details appear on invoices and reports.")}</p>
          {store ? <form onSubmit={saveStore} className="space-y-5">
            <div><label className="block font-sans text-xs uppercase mb-2" htmlFor="store-address">{t("Address")}</label><Input id="store-address" data-testid="input-store-address" value={address} onChange={e => setAddress(e.target.value)} placeholder={t("Business address")}/></div>
            <div><label className="block font-sans text-xs uppercase mb-2" htmlFor="store-contact">{t("Contact")}</label><Input id="store-contact" data-testid="input-store-contact" value={contact} onChange={e => setContact(e.target.value)} placeholder={t("Phone or email")}/></div>
            <div><span className="block font-sans text-xs uppercase mb-2">{t("Business logo")}</span><div className="flex items-center gap-4">{logoPath ? <img src={resolvedLogo(logoPath)} alt={t("Store logo preview")} className="w-16 h-16 object-contain bg-white border border-border"/> : <div className="w-16 h-16 bg-secondary grid place-items-center"><ImagePlus size={20}/></div>}<div className="flex-1"><input data-testid="input-store-logo" aria-label={t("Upload business logo")} type="file" accept="image/png,image/jpeg,image/webp" disabled={upload.isUploading} className="block w-full text-xs file:mr-3 file:bg-secondary file:border-0 file:p-2 file:text-foreground" onChange={async event => { const file=event.target.files?.[0]; if(!file) return; if(!file.type.startsWith("image/")) { fail(t("Please choose an image.")); return; } try { const result=await upload.uploadFile(file); if(result) { setLogoPath(result.objectPath); success(t("Logo uploaded. Save store details to keep it.")); } } catch { fail(t("Logo upload failed. Please try again.")); } event.target.value=""; }}/>{upload.isUploading && <span className="text-xs">{t("Uploading…")}</span>}{logoPath && <button type="button" data-testid="button-remove-logo" onClick={() => setLogoPath(null)} className="text-xs text-destructive underline mt-2">{t("Remove logo")}</button>}</div></div></div>
            <Button data-testid="button-save-store-details" type="submit" disabled={updateStore.isPending || upload.isUploading} className="w-full h-11">{updateStore.isPending ? t("Saving…") : t("Save store details")}</Button>
          </form> : <p className="text-sm text-muted-foreground">{t("Create a store to edit its identity.")}</p>}
        </section>
        <section className="bg-card border border-border p-5 sm:p-7"><p className="font-sans text-xs text-profit mb-3">{t("01 / ORGANIZE")}</p><h2 className="text-xl font-semibold">{t("Categories")}</h2><p className="text-sm text-muted-foreground mt-1 mb-5">{t("Keep expenses easy to find later.")}</p>
          {categories.isLoading ? <div className="h-20 bg-secondary animate-pulse"/> : categories.isError ? <p className="text-destructive text-sm">{t("Could not load categories.")} <button className="underline" onClick={() => categories.refetch()}>{t("Retry")}</button></p> : <div className="flex flex-wrap gap-2 mb-5">{categories.data?.map(item => <span key={`${item.id}-${item.name}`} className={`border px-3 py-1.5 text-xs ${item.builtIn ? "border-border bg-secondary" : "border-profit/40 bg-profit/10 text-profit"}`}>{item.name}</span>)}</div>}
          {store && <form onSubmit={addCategory} className="flex gap-2"><Input data-testid="input-category-name" aria-label={t("New category name")} maxLength={60} value={category} onChange={e => setCategory(e.target.value)} placeholder={t("New category")} required/><Button data-testid="button-add-category" type="submit" disabled={createCategory.isPending} aria-label={t("Add category")}><Plus size={17}/></Button></form>}
        </section>
      </div>
      <div className="space-y-5">
        <section className="bg-card border border-border p-5 sm:p-7"><div className="flex gap-3 items-center mb-2"><Bell size={19} className="text-profit"/><h2 className="text-xl font-semibold">{t("Daily reminder")}</h2></div><p className="text-sm text-muted-foreground mb-5">{t("A note when today’s entries are still missing.")}</p>
          {prefs.isLoading ? <div className="h-32 bg-secondary animate-pulse"/> : prefs.isError ? <p className="text-destructive text-sm">{t("Could not load preferences.")} <button className="underline" onClick={() => prefs.refetch()}>{t("Retry")}</button></p> : <form onSubmit={saveReminder} className="space-y-4">
            <label className="flex items-center justify-between gap-3 border border-border p-3 cursor-pointer"><span>{t("Daily reminders")}</span><input data-testid="checkbox-reminders-enabled" type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} className="w-4 h-4 accent-primary"/></label>
            <div className="grid sm:grid-cols-2 gap-3"><div><label className="font-sans text-xs uppercase block mb-2" htmlFor="reminder-time">{t("Time")}</label><Input data-testid="input-reminder-time" id="reminder-time" type="time" value={reminderTime} onChange={e => setReminderTime(e.target.value)} required className="numeric"/></div><div><label className="font-sans text-xs uppercase block mb-2" htmlFor="reminder-zone">{t("Time zone")}</label><Input data-testid="input-reminder-zone" id="reminder-zone" value={timeZone} onChange={e => setTimeZone(e.target.value)} placeholder={t("Asia/Kolkata")} required/></div></div>
            <Button data-testid="button-save-reminders" type="submit" disabled={updatePrefs.isPending} className="w-full h-11">{updatePrefs.isPending ? t("Saving…") : t("Save reminder")}</Button>
          </form>}
          <div className="border-t border-border mt-5 pt-5"><p className="font-sans text-xs uppercase text-muted-foreground mb-2">{t("Browser notifications")} · {permission === "granted" ? t("Permission granted") : permission === "denied" ? t("Blocked in browser") : permission === "unsupported" ? t("Not supported") : t("Not yet allowed")}</p><p className="text-xs text-muted-foreground leading-relaxed">{t("Notifications require this app to be open and your browser’s permission. They are not delivered in the background.")}</p><Button data-testid="button-request-notification-permission" variant="outline" size="sm" disabled={permission !== "default"} onClick={async () => { try { const result=await requestReminderPermission(); setPermission(result); if(result==="granted") success(t("Browser notifications enabled while the app is open.")); } catch { fail(t("This browser does not support notifications.")); } }} className="mt-3">{permission === "granted" ? t("Permission granted") : permission === "denied" ? t("Blocked in browser") : permission === "unsupported" ? t("Not supported") : t("Allow notifications")}</Button></div>
          <div className="border-t border-border mt-5 pt-5"><h3 className="font-semibold mb-2">{t("Due today")}</h3>{due.isLoading ? <div className="h-14 bg-secondary animate-pulse"/> : due.isError ? <p className="text-sm text-destructive">{t("Could not check due reminders.")} <button className="underline" onClick={() => due.refetch()}>{t("Retry")}</button></p> : <div className="space-y-2 text-sm">{due.data?.dailyReminderDue && due.data.missingEntryStores.map(item => <p key={`missing-${item.id}`} className="border-l-2 border-invest pl-3">{t("No entry today · {name}", { name: item.name })}</p>)}{due.data?.recurringExpensesDue.map(item => <p key={`due-${item.id}`} className="border-l-2 border-profit pl-3">{t("{name} due · {amount}", { name: item.name, amount: money(item.amount) })}</p>)}{!due.data?.dailyReminderDue && !due.data?.recurringExpensesDue.length && <p className="text-muted-foreground">{t("Nothing due right now.")}</p>}</div>}</div>
        </section>
        <section className="bg-card border border-border p-5 sm:p-7"><p className="font-sans text-xs text-profit mb-3">{t("02 / REPEAT")}</p><h2 className="text-xl font-semibold">{t("Recurring expenses")}</h2><p className="text-sm text-muted-foreground mt-1 mb-5">{t("Keep rent, utilities and other monthly dates on your radar. A date on the 29th–31st is due only in months with that day.")}</p>
          {expenses.isLoading ? <div className="h-16 bg-secondary animate-pulse"/> : expenses.isError ? <p className="text-destructive text-sm mb-4">{t("Could not load expenses.")} <button className="underline" onClick={() => expenses.refetch()}>{t("Retry")}</button></p> : expenses.data?.length ? <div className="divide-y divide-border mb-5">{expenses.data.map(item => <div key={item.id} className="flex gap-3 justify-between items-center py-3"><div><p className="font-medium">{item.name}</p><p className="font-sans text-xs text-muted-foreground"><span className="numeric">{money(item.amount)}</span> {t("· day")} <span className="numeric">{item.dueDay}</span> {item.active ? "" : "· inactive"}</p></div>{item.active && <button data-testid={`button-deactivate-expense-${item.id}`} disabled={deleteExpense.isPending} onClick={() => { if(!window.confirm(t("Deactivate {name}? Future reminders for this expense will stop.", { name: item.name }))) return; deleteExpense.mutate({expenseId:item.id}, {onSuccess:()=>{client.invalidateQueries({queryKey:getListRecurringExpensesQueryKey(storeId)});client.invalidateQueries({queryKey:getGetDueRemindersQueryKey()});success(t("Recurring expense deactivated."));},onError:()=>fail(t("Could not deactivate expense."))}); }} className="text-destructive hover:bg-destructive/10 p-2" aria-label={t("Deactivate {name}", { name: item.name })}><Trash2 size={17}/></button>}</div>)}</div> : <p className="border border-dashed border-border p-4 text-sm text-muted-foreground mb-5">{t("No recurring expenses yet.")}</p>}
          {store && <form onSubmit={addExpense} className="space-y-3 border-t border-border pt-5"><div><label htmlFor="expense-name" className="font-sans text-xs uppercase block mb-2">{t("Expense")}</label><Input id="expense-name" data-testid="input-expense-name" value={expenseName} onChange={e=>setExpenseName(e.target.value)} placeholder={t("e.g. Monthly rent")} required/></div><div className="grid grid-cols-2 gap-3"><div><label htmlFor="expense-amount" className="font-sans text-xs uppercase block mb-2">{t("Amount")}</label><Input id="expense-amount" data-testid="input-expense-amount" type="number" min="0" step="0.01" value={expenseAmount} onChange={e=>setExpenseAmount(e.target.value)} required className="numeric"/></div><div><label htmlFor="expense-day" className="font-sans text-xs uppercase block mb-2">{t("Day of month")}</label><Input id="expense-day" data-testid="input-expense-day" type="number" min="1" max="31" step="1" value={expenseDay} onChange={e=>setExpenseDay(e.target.value)} required className="numeric"/></div></div><Button data-testid="button-add-expense" disabled={createExpense.isPending} type="submit" variant="outline" className="w-full gap-2"><Plus size={16}/>{createExpense.isPending ? t("Adding…") : t("Add recurring expense")}</Button></form>}
        </section>
      </div>
    </div>
  </div></main>;
}