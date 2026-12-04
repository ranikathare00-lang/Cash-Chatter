import { config as loadDotenv } from "dotenv";
import { defineConfig } from "drizzle-kit";
import path from "path";

loadDotenv({ path: path.resolve(__dirname, "../../.env") });

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set to your Supabase Postgres connection string");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
