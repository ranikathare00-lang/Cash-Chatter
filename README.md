# Cash Chatter

A daily cashbook and optional accounting workspace for Indian small shop owners, powered by Supabase (PostgreSQL, Storage, and Auth).

## Local Setup

1. Install dependencies with `pnpm`:
   ```bash
   pnpm install
   ```
2. Configure `.env` (see `.env.example`):
   - `DATABASE_URL`: Supabase Postgres URI (Session pooler recommended for IPv4 compatibility).
   - `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY`: Used by the API server for private Supabase Storage (`cash-chatter-objects`) and linked-identity management.
   - `VITE_SUPABASE_URL` & `VITE_SUPABASE_PUBLISHABLE_KEY`: Used by the React frontend for optional Email / Google sign-in.
   - `SESSION_SECRET`: Long random secret (32+ chars) for `express-session`.
3. Run the backend API server (port `8080`) and frontend dev server (port `21276`):
   ```bash
   pnpm run dev:api
   pnpm run dev:web
   ```
4. Open `http://localhost:21276` in your browser.

## Deploying to Vercel

1. Push this repository to GitHub and import it in Vercel (Framework Preset: **Other** — `vercel.json` handles the pnpm build, static output, and `/api` serverless function).
2. Add these Environment Variables in **Vercel Project Settings → Environment Variables**:
   - `DATABASE_URL`
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_STORAGE_BUCKET` (`cash-chatter-objects`)
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `SESSION_SECRET` (generate a strong random string)
3. Deploy! Vercel automatically sets `VERCEL_URL` / `VERCEL_PROJECT_PRODUCTION_URL` for trusted API origins, serves the Vite app from `artifacts/cash-chatter/dist/public`, and routes `/api/*` to `api/index.mjs`.
