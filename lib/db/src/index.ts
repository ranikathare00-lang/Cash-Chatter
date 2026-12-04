import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

function getCurrentDir(): string {
  if (typeof __dirname === "string") return __dirname;
  if (typeof import.meta !== "undefined" && import.meta.url) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  return process.cwd();
}

if (!process.env.DATABASE_URL && !process.env.VERCEL) {
  const dirname = getCurrentDir();
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
    path.resolve(dirname, "../../../.env"),
    path.resolve(dirname, "../../../../.env"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate });
      break;
    }
  }
}

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set to your Supabase Postgres connection string.",
  );
}

const connectionString = process.env.DATABASE_URL;
const isLocalDb =
  connectionString.includes("127.0.0.1") ||
  connectionString.includes("localhost");

export const pool = new Pool({
  connectionString,
  max: process.env.VERCEL ? 5 : 10,
  ...(isLocalDb || connectionString.includes("sslmode=disable")
    ? {}
    : { ssl: { rejectUnauthorized: false } }),
});
export const db = drizzle(pool, { schema });

export async function closeDatabase(): Promise<void> {
  await pool.end();
}

export * from "./schema";
