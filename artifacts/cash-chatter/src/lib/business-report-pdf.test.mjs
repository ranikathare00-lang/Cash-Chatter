import assert from "node:assert/strict";
import test from "node:test";
import { formatBusinessReportPeriod } from "./business-report-format.ts";

test("formats report periods with the receipt date style", () => {
  assert.equal(formatBusinessReportPeriod("2026-11-30", "2026-11-30"), "30 Nov 2026");
  assert.equal(
    formatBusinessReportPeriod("2026-11-01", "2026-11-30"),
    "01 Nov 2026 – 30 Nov 2026",
  );
});
