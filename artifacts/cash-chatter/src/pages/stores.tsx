import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Archive, ArchiveRestore, Pencil, Plus, Store as StoreIcon } from "lucide-react";
import {
  useGetMe, useListStores, useListArchivedStores, useCreateStore, useUpdateStore, useArchiveStore, useRestoreStore,
  getGetMeQueryKey, getListStoresQueryKey, getListArchivedStoresQueryKey,
} from "@workspace/api-client-react";
import type { Store } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trackEvent } from "@/lib/analytics";
import { useI18n } from "@/i18n";
import { getSelectedStoreId, setSelectedStoreId } from "@/lib/active-store";

export default function Stores() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<Store | null>(null);
  const [archiving, setArchiving] = useState<Store | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState("");
  const initializedStores = useRef(false);
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  useEffect(() => { if (me.isError) navigate("/login"); }, [me.isError, navigate]);
  const active = useListStores({ query: { enabled: !!me.data, queryKey: getListStoresQueryKey() } });
  const archived = useListArchivedStores({ query: { enabled: !!me.data && showArchived, queryKey: getListArchivedStoresQueryKey() } });
  const create = useCreateStore();
  const update = useUpdateStore();
  const archive = useArchiveStore();
  const restore = useRestoreStore();
  useEffect(() => {
    if (!active.data || initializedStores.current) return;
    initializedStores.current = true;
    if (active.data.length === 0) setCreateOpen(true);
  }, [active.data]);
  const firstStoreSetup = !active.data?.length && !editing;
  const refresh = () => {
    client.invalidateQueries({ queryKey: getListStoresQueryKey() });
    client.invalidateQueries({ queryKey: getListArchivedStoresQueryKey() });
  };
  const select = (id: number) => {
    trackEvent("store_selected");
    setSelectedStoreId(id);
    navigate("/cashbook");
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    setError("");
    if (editing) {
      update.mutate({ storeId: editing.id, data: { name: clean } }, {
        onSuccess: () => { refresh(); setEditing(null); setName(""); },
        onError: () => setError(t("Could not rename this store. Please try again.")),
      });
    } else {
      create.mutate({ data: { name: clean } }, {
        onSuccess: (store) => {
          trackEvent("store_created");
          client.setQueryData<Store[]>(getListStoresQueryKey(), current =>
            [...(current ?? []).filter(item => item.id !== store.id), store],
          );
          refresh();
          setCreateOpen(false); setName("");
          select(store.id);
        },
        onError: () => setError(t("Could not create this store. Please try again.")),
      });
    }
  };
  if (me.isLoading || (me.data && active.isLoading)) return <div className="min-h-[100dvh] max-w-5xl mx-auto p-6 space-y-5"><div className="h-8 w-48 bg-secondary animate-pulse" /><div className="h-28 bg-secondary animate-pulse" /><div className="h-28 bg-secondary animate-pulse" /></div>;
  if (!me.data) return null;
  return <main className="min-h-[100dvh] bg-background px-4 py-8 sm:px-8 sm:py-12">
    <div className="mx-auto max-w-[1380px]">
      <button data-testid="button-back-cashbook" onClick={() => navigate("/cashbook")} className="inline-flex items-center gap-2 text-xs font-sans text-muted-foreground hover:text-foreground mb-9"><ArrowLeft size={15}/> {t("Cash Book").toUpperCase()}</button>
      <div className="flex flex-wrap items-end justify-between gap-5 border-b border-border pb-7">
        <div><p className="font-sans text-[11px] uppercase tracking-[.22em] text-profit mb-3">{t("Workspace /")} <span className="numeric">{me.data.mobile}</span></p><h1 className="font-serif text-5xl sm:text-6xl font-medium tracking-tight">{t("Your stores")}<span className="text-profit">.</span></h1><p className="text-muted-foreground mt-3">{t("Keep each business in its own ledger.")}</p></div>
        <Button data-testid="button-new-store" onClick={() => { setName(""); setError(""); setCreateOpen(true); }} className="h-11 gap-2"><Plus size={16}/> {t("New store")}</Button>
      </div>
      {active.isError ? <div className="mt-8 border border-destructive/30 p-6"><p>{t("We couldn't load your stores.")}</p><Button variant="outline" className="mt-4" onClick={() => active.refetch()}>{t("Retry")}</Button></div> : active.data?.length ? <div className="grid md:grid-cols-2 gap-3 mt-8">
        {active.data.map((store, index) => <article key={store.id} data-testid={`card-store-${store.id}`} className="bg-card border border-border hover:border-primary/50 transition-colors p-5 sm:p-6 group">
          <div className="flex justify-between items-start gap-3"><span className="w-10 h-10 bg-secondary grid place-items-center text-primary"><StoreIcon size={19}/></span><span className="numeric text-xs text-muted-foreground">/{String(index+1).padStart(2,"0")}</span></div>
          <h2 className="font-serif text-[28px] font-medium mt-7 truncate">{store.name}</h2><p className="font-sans text-xs text-muted-foreground mt-1">{t("Next invoice ·")} <span className="numeric">{String(store.invoiceCounter + 1).padStart(4,"0")}</span></p>
          <div className="flex flex-wrap items-center gap-2 mt-7 border-t border-border pt-4">
            <Button data-testid={`button-select-store-${store.id}`} onClick={() => select(store.id)} size="sm" className="gap-2 mr-auto">{t("Open ledger")} <ArrowRight size={14}/></Button>
            <Button data-testid={`button-rename-store-${store.id}`} variant="outline" size="sm" onClick={() => { setEditing(store); setName(store.name); setError(""); }} className="gap-1"><Pencil size={13}/> {t("Rename")}</Button>
            <Button data-testid={`button-archive-store-${store.id}`} variant="outline" size="sm" onClick={() => { setArchiving(store); setError(""); }} className="gap-1 text-destructive"><Archive size={13}/> {t("Archive")}</Button>
          </div>
        </article>)}
      </div> : <div className="mt-8 border border-dashed border-border p-10 sm:p-16 text-center"><StoreIcon size={28} className="mx-auto text-profit mb-5"/><h2 className="text-2xl font-semibold">{t("A ledger starts here.")}</h2><p className="text-muted-foreground mt-2">{t("Create a store to begin recording the everyday numbers.")}</p></div>}
      <section className="mt-12 border-t border-border pt-6">
        <button data-testid="button-toggle-archived" onClick={() => setShowArchived(!showArchived)} className="flex w-full items-center justify-between text-left font-semibold text-lg"><span className="flex items-center gap-3"><Archive size={17}/> {t("Archived stores")}</span><span className="font-sans text-xs text-muted-foreground">{showArchived ? "HIDE −" : "SHOW +"}</span></button>
        {showArchived && <div className="mt-5 space-y-2">{archived.isLoading ? <div className="h-20 bg-secondary animate-pulse"/> : archived.isError ? <div className="text-sm text-destructive">{t("Could not load archived stores.")} <button onClick={() => archived.refetch()} className="underline">{t("Retry")}</button></div> : !archived.data?.length ? <p className="text-sm text-muted-foreground border border-dashed border-border p-6">{t("No archived stores. Nothing is tucked away.")}</p> : archived.data.map(store => <div key={store.id} className="border border-border bg-card p-4 flex items-center justify-between gap-3"><div><p className="font-semibold">{store.name}</p><p className="text-xs text-muted-foreground">{t("Entries are retained")}</p></div><Button data-testid={`button-restore-store-${store.id}`} variant="outline" disabled={restore.isPending} onClick={() => { setError(""); restore.mutate({storeId:store.id}, {onSuccess:refresh,onError:()=>setError(t("Could not restore the store."))}); }} className="gap-2"><ArchiveRestore size={15}/> {t("Restore")}</Button></div>)}</div>}
        {error && !createOpen && !editing && !archiving && <p role="alert" className="text-destructive text-sm mt-3">{error}</p>}
      </section>
    </div>
    <Dialog open={createOpen || !!editing} onOpenChange={(open) => { if (!open) { setCreateOpen(false); setEditing(null); setError(""); } }}>
      <DialogContent className="rounded-none bg-card">
        <DialogHeader>
          <DialogTitle className="text-2xl">
            {editing ? t("Rename store") : firstStoreSetup ? t("Set up your business") : t("Create a store")}
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {firstStoreSetup
            ? t("Enter your business name or your own name. You can change it later.")
            : t("A clear name makes switching between ledgers easier.")}
        </p>
        <form onSubmit={save} className="space-y-5 pt-2">
          <div>
            <label htmlFor="store-name" className="mb-2 block font-sans text-xs uppercase">
              {firstStoreSetup ? t("Business or owner name") : t("Store name")}
            </label>
            <Input id="store-name" data-testid="input-store-name" value={name} maxLength={100} onChange={e => setName(e.target.value)} placeholder={t("e.g. Market Street")} autoFocus required />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button data-testid="button-save-store" type="submit" disabled={create.isPending || update.isPending} className="h-11 w-full">
            {create.isPending || update.isPending ? t("Saving…") : editing ? t("Save name") : firstStoreSetup ? t("Continue") : t("Create store")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
    <Dialog open={!!archiving} onOpenChange={open => { if (!open) setArchiving(null); }}><DialogContent className="rounded-none bg-card"><DialogHeader><DialogTitle className="text-2xl">{t("Archive {name}?", { name: archiving?.name ?? "" })}</DialogTitle></DialogHeader><p className="text-muted-foreground leading-relaxed">{t("This store will be hidden from your active workspace. Its stored entries and invoices remain intact, and you can restore it here anytime.")}</p>{error && <p role="alert" className="text-destructive text-sm">{error}</p>}<div className="flex gap-2 justify-end mt-4"><Button data-testid="button-cancel-archive" variant="outline" onClick={() => setArchiving(null)}>{t("Keep store")}</Button><Button data-testid="button-confirm-archive" variant="destructive" disabled={archive.isPending} onClick={() => archiving && archive.mutate({storeId:archiving.id}, {onSuccess: () => { if(getSelectedStoreId() === archiving.id) setSelectedStoreId(null); refresh(); setArchiving(null); },onError:()=>setError(t("Could not archive this store."))})}>{archive.isPending ? t("Archiving…") : t("Archive store")}</Button></div></DialogContent></Dialog>
  </main>;
}