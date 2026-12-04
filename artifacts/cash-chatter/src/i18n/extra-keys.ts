import { msg } from "./index";
// Imported for side-effect-free extraction only.

/**
 * Strings produced outside React (pure libs with their own tests, server
 * enums) that are translated at render time with t(value). Listing them here
 * lets the extraction script include them in the dictionaries.
 */
export const EXTRA_KEYS = [
  // src/lib/profit-change.ts details
  msg("Monthly comparison is loading"),
  msg("No entries this month or last month"),
  msg("New activity this month"),
  msg("Change from last month; last month’s profit was ₹0"),
  msg("Net outflow this month"),
  msg("Change from last month’s zero profit"),
  msg("No entries this month; last month’s profit was ₹0"),
  msg("No profit in either month"),
  msg("No entries this month · rupee change from last month"),
  msg("Rupee change from last month"),
  msg("No entries this month"),
  msg("vs. last month’s profit"),
  // Payment method enum values (data stays English; display is translated)
  msg("Cash"),
  msg("UPI"),
  msg("Bank"),
  // Report titles built from the period name
  msg("Weekly report"),
  msg("Monthly report"),
  msg("Financial year report"),
  // Audit actions from the API
  msg("created"),
  msg("updated"),
  msg("deleted"),
];
