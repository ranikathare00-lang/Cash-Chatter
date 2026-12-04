type SearchableEntry = {
  description: string;
  date: string;
  invest: string | number;
  profit: string | number;
  total: string | number;
};

const monthAbbreviations = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function isValidDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isoDateParts(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  return isValidDate(year, month, day) ? { year, month, day } : null;
}

function searchDateParts(value: string): { year: number; month: number; day: number } | null {
  const normalized = value.trim();
  const iso = isoDateParts(normalized);
  if (iso) return iso;

  const friendly = /^(\d{1,2})\s+([a-z]{3})\s+(\d{4})$/i.exec(normalized);
  if (friendly) {
    const [, dayText, monthText, yearText] = friendly;
    const month = monthAbbreviations.findIndex(item => item.toLocaleLowerCase() === monthText.toLocaleLowerCase()) + 1;
    const year = Number(yearText), day = Number(dayText);
    return month && isValidDate(year, month, day) ? { year, month, day } : null;
  }

  const indian = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(normalized);
  if (indian) {
    const [, dayText, monthText, yearText] = indian;
    const year = Number(yearText), month = Number(monthText), day = Number(dayText);
    return isValidDate(year, month, day) ? { year, month, day } : null;
  }
  return null;
}

function dateSearchValues(value: string): string[] {
  const parts = isoDateParts(value);
  if (!parts) return [value];
  const { year, month, day } = parts;
  return [
    value,
    `${String(day).padStart(2, "0")} ${monthAbbreviations[month - 1]} ${year}`,
    `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`,
  ];
}

function canonicalAmount(value: string | number): string | null {
  const text = String(value).trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const [, sign, integerText, decimalText = ""] = match;
  const integer = integerText.replace(/^0+(?=\d)/, "");
  const decimal = decimalText.replace(/0+$/, "");
  const isZero = /^0+$/.test(integer) && decimal.length === 0;
  return `${sign === "-" && !isZero ? "-" : ""}${integer}${decimal ? `.${decimal}` : ""}`;
}

function parseAmountSearch(value: string): string | null {
  const match = /^(?:(?:₹|rs\.?|inr)\s*)?([+-]?\d[\d,]*(?:\.\d+)?)\s*(?:(?:₹|rs\.?|inr))?$/i.exec(value.trim());
  if (!match) return null;
  const rawAmount = match[1];
  const [integerPart] = rawAmount.replace(/^[+-]/, "").split(".");
  if (integerPart.includes(",")) {
    const validGrouping = /^\d{1,3}(?:,\d{3})+$/.test(integerPart)
      || /^\d{1,2}(?:,\d{2})*,\d{3}$/.test(integerPart);
    if (!validGrouping) return null;
  }
  return canonicalAmount(rawAmount.replaceAll(",", ""));
}

export function matchesEntrySearch(
  entry: SearchableEntry,
  storeName: string,
  categoryName: string,
  query: string,
): boolean {
  const needle = query.toLocaleLowerCase();
  const parsedDate = searchDateParts(query);
  const normalizedDate = parsedDate
    ? `${String(parsedDate.year).padStart(4, "0")}-${String(parsedDate.month).padStart(2, "0")}-${String(parsedDate.day).padStart(2, "0")}`
    : null;
  if (normalizedDate && entry.date === normalizedDate) return true;

  const textValues = [
    entry.description,
    storeName,
    categoryName,
  ];
  // Full date input is an exact date selector, not a substring search over
  // rendered date formats (e.g. "2 Jun 2026" must not match June 12 or 22).
  if (!normalizedDate) textValues.push(...dateSearchValues(entry.date));
  const textMatch = textValues.some(value => value.toLocaleLowerCase().includes(needle));
  if (textMatch) return true;

  const amount = parseAmountSearch(query);
  if (amount === null) return false;
  return [entry.invest, entry.profit, entry.total]
    .some(value => canonicalAmount(value) === amount);
}