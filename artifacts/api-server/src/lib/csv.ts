export function csvCell(value: string | number): string {
  let cell = String(value);
  if (typeof value === "string" && /^[\s\u0000-\u001f\u007f]*[=+\-@]/u.test(cell)) {
    cell = `'${cell}`;
  }
  return `"${cell.replaceAll('"', '""')}"`;
}