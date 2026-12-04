---
name: Localization and export boundaries
description: Why display translations must stay separate from financial data and machine-readable exports
---

Translate display labels without accidentally changing stored financial identifiers or export contracts. The 2026-11-29 specification explicitly requests removing XML/Tally XML exports and introducing clean transaction CSV and accountant XLSX, so the former preserve-XML rule no longer applies.

**Why:** Cash Chatter's multilingual UI must not break existing financial history or integrations that rely on stable English identifiers.

**How to apply:** Translate enums only when rendering. Preserve machine-readable exports unless an explicitly versioned contract change is requested.

For invoice and report PDFs, render display text through the browser and capture the shaped result into PDF page images. Wait for web fonts before capture and keep PDF labels in the selected catalog language.

**Why:** The built-in PDF fonts do not shape Indic scripts. Browser rendering uses the app's script fonts and preserves visible glyphs, including the rupee sign, without tofu boxes.

**How to apply:** Keep issued invoice values sourced from the immutable invoice snapshot, and keep CSV/Tally machine contracts separate from localized PDF display labels. Rasterized PDF text is visual rather than selectable; use an embedded-font shaping path if searchable text becomes a requirement. Native-speaker review is still required for draft translations.
