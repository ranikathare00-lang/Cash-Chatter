type EntryDeletionOperations<TEntry> = {
  lockOwnedStore: () => Promise<boolean>;
  loadFreshEntry: () => Promise<TEntry | null>;
  deleteEntry: (entry: TEntry) => Promise<boolean>;
  writeAudit: (entry: TEntry) => Promise<void>;
};

/**
 * Coordinate an owned entry deletion within its caller's transaction. Audit history
 * is recorded only after the database confirms that the entry row was deleted.
 */
export async function deleteEntryWithAudit<TEntry>({
  lockOwnedStore,
  loadFreshEntry,
  deleteEntry,
  writeAudit,
}: EntryDeletionOperations<TEntry>): Promise<boolean> {
  if (!(await lockOwnedStore())) return false;
  const freshEntry = await loadFreshEntry();
  if (!freshEntry) return false;
  if (!(await deleteEntry(freshEntry))) return false;
  await writeAudit(freshEntry);
  return true;
}