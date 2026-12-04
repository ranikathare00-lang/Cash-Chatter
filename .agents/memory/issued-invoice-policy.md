---
name: Issued invoice snapshot policy
description: Why saved invoice previews and PDFs must not inherit later entry or store changes
---

Issued invoices are historical documents. Use their saved issuance values for previews and all PDF download paths. If a financial breakdown was not saved at issuance, omit it instead of reconstructing it from the current entry.

**Why:** Adding live Invest/Profit values to an older saved invoice can make its breakdown disagree with its frozen amount after an entry edit. Later entry deletion or store-detail changes must not rewrite an issued document.

**How to apply:** Keep the unissued-entry workflow live, but treat an issued invoice's empty saved address, contact, or logo as intentional. Do not substitute current store settings. Adding a richer historical breakdown requires an explicit snapshot design, not a live lookup.