/**
 * Return an Indian mobile number in the canonical 10-digit form used by the API.
 * Accepts a pasted +91/91 country code or a leading domestic trunk 0.
 */
export function normalizeIndianMobile(value: string): string {
  let digits = value.replace(/\D/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("91")) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}
