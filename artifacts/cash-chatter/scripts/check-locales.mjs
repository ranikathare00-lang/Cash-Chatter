// Read-only catalog regression check. Run: node scripts/check-locales.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function readCatalog(language) {
  const source = readFileSync(new URL(`../src/i18n/locales/${language}.ts`, import.meta.url), "utf8");
  const entries = [...source.matchAll(/^\s*("(?:[^"\\]|\\.)*"):\s*("(?:[^"\\]|\\.)*")/gm)]
    .map((match) => [JSON.parse(match[1]), JSON.parse(match[2])]);
  assert.ok(entries.length > 0, `${language}: catalog is empty`);
  assert.equal(new Set(entries.map(([key]) => key)).size, entries.length, `${language}: duplicate keys`);
  return Object.fromEntries(entries);
}

const placeholders = (text) => [...text.matchAll(/\{+\w+\}+/g)].map((match) => match[0]).sort();
const english = readCatalog("en");
for (const language of ["en", "hi", "kn", "mr", "ta", "te"]) {
  const catalog = readCatalog(language);
  assert.deepEqual(Object.keys(catalog).sort(), Object.keys(english).sort(), `${language}: key mismatch`);
  for (const [key, text] of Object.entries(catalog)) {
    assert.ok(text.trim(), `${language}: blank translation: ${key}`);
    assert.ok(!text.includes("\uFFFD"), `${language}: corrupted character: ${key}`);
    assert.deepEqual(placeholders(text), placeholders(english[key]), `${language}: placeholder mismatch: ${key}`);
  }
  console.log(`${language}: ${Object.keys(catalog).length} entries passed catalog checks`);
}
