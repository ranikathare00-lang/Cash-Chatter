export function balanceSide(value: number): "DR" | "CR" {
  return value < 0 ? "CR" : "DR";
}

export function formatBalance(
  value: number,
  formatMoney: (amount: number) => string,
): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return `${formatMoney(Math.abs(safeValue))} ${balanceSide(safeValue)}`;
}

export function paginateRows<T>(rows: T[], pageSize = 10): T[][] {
  const size = Math.max(1, Math.floor(pageSize));
  if (!rows.length) return [[]];
  const pages: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    pages.push(rows.slice(index, index + size));
  }
  return pages;
}
