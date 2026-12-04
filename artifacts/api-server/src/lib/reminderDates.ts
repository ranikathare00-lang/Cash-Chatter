export function isMonthlyExpenseDue(
  dueDay: number,
  year: number,
  month: number,
  localDay: number,
): boolean {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return localDay === Math.min(dueDay, lastDay);
}