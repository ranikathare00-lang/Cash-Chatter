import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

function getCurrentDir(): string {
  if (typeof __dirname === "string") return __dirname;
  if (typeof import.meta !== "undefined" && import.meta.url) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  return process.cwd();
}

if (!process.env.VERCEL) {
  const dirname = getCurrentDir();
  for (const candidate of [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
    path.resolve(dirname, "../../../.env"),
    path.resolve(dirname, "../../../../.env"),
  ]) {
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate });
      break;
    }
  }
}

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = "development";
}
