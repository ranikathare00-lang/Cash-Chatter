# Cash Chatter

A daily cashbook and optional accounting workspace for Indian small shop owners. Record daily cash entries simply, then review financial-year reports, invoices, vouchers, and ledger exports when needed.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080)
- `pnpm --filter @workspace/cash-chatter run dev` — run the frontend (port 21276)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string
- Required env: `SESSION_SECRET` — session secret for express-session

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- Frontend: React + Vite + Wouter + TanStack Query + Tailwind + shadcn/ui
- API: Express 5 with express-session
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- Auth: Mobile number + six-digit PIN (bcrypt hashed), session-based; signup may optionally verify email via the connected Gmail integration
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `lib/api-spec/openapi.yaml` — single source of truth for all API contracts
- `lib/db/src/schema/` — Drizzle ORM table definitions (users, stores, entries, invoices, audit history, auth throttles)
- `artifacts/api-server/src/routes/` — Express route handlers
- `artifacts/cash-chatter/src/` — React frontend (cashbook, reports, ledger, settings, and supporting pages)
- `lib/api-client-react/src/generated/` — generated React Query hooks
- `lib/api-zod/src/generated/` — generated Zod validation schemas

## Architecture decisions

- Session-based auth (express-session) instead of JWT — simpler for a small personal app
- Mobile + six-digit PIN is the primary sign-in method. During signup, email verification is optional; no email or failed Gmail delivery must not block account creation.
- Multi-store: each user can have multiple stores; store ID saved to localStorage on selection
- Entry total auto-calculated as invest + profit, stored in DB and recalculated on update
- Daily entries scoped by storeId + date (YYYY-MM-DD string)

## Product

- Landing page → Login (mobile + PIN) → optional account confirmation and email code → Store picker → Cashbook
- Cashbook: date header, entry table (Description / Invest / Profit / Total / Payment Method), daily summary at bottom
- Add / Edit / Delete entries with auto-calculated totals
- Payment methods: Cash, UPI, Bank
- Accounting workspace: April–March financial years, immutable voucher identifiers, entry audit trail, cash-flow and debit/credit statements, explicit GST references, accountant-ready PDF, XLSX and CSV exports

## User preferences

- Calm cream/navy/green notebook aesthetic; expressive serif headings and restrained sans-serif interface
- No emojis in UI
- Daily cashbook stays approachable; detailed accounting and GST belong in their dedicated views
- Mobile-friendly and fully usable on desktop with mouse and keyboard

## Gotchas

- Run `pnpm run typecheck:libs` after adding new schema files before typechecking API server
- Re-run codegen after every openapi.yaml change: `pnpm --filter @workspace/api-spec run codegen`
- Session cookie is `sameSite: "none"` in production (required for cross-origin proxy), `"lax"` in dev

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
