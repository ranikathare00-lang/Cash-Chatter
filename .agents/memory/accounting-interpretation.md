---
name: Cash Chatter accounting interpretation
description: User-confirmed meanings for legacy cashbook fields and PIN recovery
---

Legacy Invest records represent cost/outflow and legacy Profit records represent income/inflow, not net earnings. The user's current vocabulary is Cost/Expense, Income/Sales, and Profit = Income − Cost. Closing balance remains opening balance + actual money in − actual money out. Do not expose the old Total as a ledger option or treat it as a cash balance; preserve historical stored amounts.

**Why:** The user confirmed the closing-balance equation and on 2026-11-29 explicitly requested clearer labels and removal of the Legacy total ledger choice without deleting historical data.

**How to apply:** Keep column names separate from their display meanings during migrations. Credit sales/purchases and later settlements must distinguish profit, cash movement and receivable/payable; never recognize the same income or expense again when settling a debt.

For shared and exported records, show opening and closing balance amounts with DR/CR, but do not print the balance formula or a calculation explanation. Keep calculations in code and use the existing calculated values.

**Why:** The user explicitly requested clean customer-facing shares, ledgers, PDFs and bills without formula text, with balance sides visible.

**How to apply:** Apply this to text/image shares and PDF/ledger exports. Do not change the underlying accounting calculation or reconstruct balances from display values.

The latest requested scan policy is automatic persistence as Needs review, but only after mandatory date, description and amount and any required date/UPI confirmations are supplied. Keep receipt dates, require missing facts instead of inventing them, and make later review/editing available.

**Why:** On 2026-11-29 the user explicitly replaced the previous always-manual-save OCR policy with automatic entries marked Needs review. OCR remains uncertain and must not silently fabricate financial facts.

**How to apply:** Implement explicit draft/posted semantics without duplicate posting. For GST-marked entries, profit uses taxable amounts while actual cash uses paid gross amounts; never infer GST for unmarked entries or double-count it.

Ordinary signed-in PIN changes require the current PIN. Forgotten-PIN recovery is allowed only through a recovery code sent to the account's already-verified email or an authenticated email/Google identity already linked to that account. A successful recovery preserves the account and financial records, requires a six-digit PIN, and revokes every existing Cash Chatter session.

**Why:** The recovery flow was explicitly expanded to permit verified-email or already-linked-identity recovery; a mobile number alone is not proof of ownership.

**How to apply:** Keep current-PIN verification on ordinary PIN changes. Never allow unverified email, mobile-only, or new/unlinked identities to recover a forgotten PIN; reset only the existing user record and invalidate its sessions.