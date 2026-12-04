---
name: Six-digit PIN migration and identity linkage
description: The customer's PIN-length decision and account-linking invariants.
---

Normal sign-in, signup, and PIN changes must require exactly six digits. Existing four-digit accounts may use the old PIN one time only to set a six-digit PIN; that check must never grant access to the cashbook. Email and Google identities must attach to the existing local account so the same financial records remain available rather than creating a duplicate cashbook. After five failed PIN attempts, the retry lock must be no longer than two minutes.

**Why:** The user explicitly chose six digits only and selected a one-time legacy-PIN upgrade for existing customers. They also requested a maximum two-minute PIN retry lock after repeated failures.

**How to apply:** Keep legacy PIN verification isolated to the upgrade flow, preserve the local account and its financial records during identity linking, invalidate prior sessions when credentials change, and show a distinct retry-limit message instead of mislabeling a lockout as a wrong PIN.

Removed provider links must remain revoked in durable state. A provider sign-in must not silently restore a removed link through verified-email matching; reconnecting requires explicit account-PIN verification.

**Why:** Cash Chatter can auto-link a verified provider email to an existing account. Deleting only the active mapping would therefore undo a customer's removal the next time they sign in.

**How to apply:** Preserve a revocation marker, reject automatic provider mapping for that identity, and clear the marker only after the customer proves the existing account PIN.
