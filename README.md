# Cash Chatter

A daily cashbook and optional accounting workspace for Indian small shop owners, powered by Supabase (PostgreSQL, Storage, and Auth).

## Local Setup

1. Install dependencies with `pnpm`:
   ```bash
   pnpm install
   ```
2. Configure `.env` (see `.env.example`):
   - Set `DATABASE_URL` to your Supabase Postgres connection string (Supabase Dashboard -> Connect).
   - Set `SUPABASE_SERVICE_ROLE_KEY` from Supabase Dashboard -> Project Settings -> API (needed for private receipt/logo uploads in Supabase Storage and linked-identity management).
   - `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are used by the React frontend for optional Email / Google sign-in.
3. Run the backend API server (port `8080`) and frontend dev server (port `21276`):
   ```bash
   pnpm run dev:api
   pnpm run dev:web
   ```
4. Open `http://localhost:21276` in your browser.
