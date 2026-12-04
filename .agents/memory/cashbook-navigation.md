---
name: Cashbook navigation consistency
description: Why store/day navigation and one-time entry deep links must be reconciled together
---

Manual cashbook store/day changes must update the URL and remove an obsolete entry target. A specific-entry deep link is consumed once per navigation transition, not permanently for a mounted component.

**Why:** A calendar could visibly change the day while retaining the old date in the URL, so reloading restored the wrong day's records. A lifetime blacklist of opened targets also prevented returning to a previously visited entry, while syncing only when the date value changed missed different targets on the same date.

**How to apply:** When changing cashbook navigation, verify reloads, same-mounted entry A → B → A, back/forward, manual day/store changes followed by a deep link, and dismissal followed by a refetch. Reconcile URL transitions against owned stores and loaded entry data, but do not let ordinary renders or refetches reopen a dismissed detail.

The same transition rule applies to query-selected invoices. Subscribe to query-string changes explicitly rather than assuming pathname navigation will trigger selection.

**Why:** The installed router's location subscription does not reliably notify a component when only the query changes. Cached data can leave an old invoice selected, and permanently remembering a handled invoice prevents returning to it after another selection.

**How to apply:** For any query-driven document screen, verify same-path A → B → A selection and recovery from an invalid target with already-cached data. Keep manual selection and URL selection synchronized.