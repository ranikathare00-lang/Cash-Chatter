export function normalizeLegacyPrivateObjectPath(path: string): string {
  const legacyPrefix = "/api/storage/objects/";
  return path.startsWith(legacyPrefix) ? path.slice("/api/storage".length) : path;
}