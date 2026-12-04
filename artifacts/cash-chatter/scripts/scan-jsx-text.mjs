// Lists visible English left in JSX: JSXText, user-facing string attributes and string literals inside JSX expressions.
// Usage: node scripts/scan-jsx-text.mjs   (exit code 1 when anything is found)
import ts from "typescript";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
const root = new URL("..", import.meta.url).pathname;
const files = [];
(function walk(d) { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (!/ui$|i18n$/.test(p)) walk(p); } else if (n.endsWith(".tsx")) files.push(p); } })(join(root, "src"));
const ATTRS = new Set(["title", "placeholder", "aria-label", "alt", "aria-description", "label"]);
const ok = s => !/[A-Za-z]{2,}/.test(s) || /^(Cash Chatter|CSV|PDF|GST|UPI|PhonePe|INR|FY|ID|OK|Ctrl\+?[A-Z]?|Esc|[A-Z]{1,3})$/.test(s.trim());
let found = 0;
for (const f of files) {
  const src = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const report = (node, text) => { const { line } = src.getLineAndCharacterOfPosition(node.getStart()); console.log(`${relative(root, f)}:${line + 1}: ${text.trim().replace(/\s+/g, " ").slice(0, 160)}`); found++; };
  const inT = n => { for (let p = n.parent; p; p = p.parent) { if (ts.isCallExpression(p) && /^(t|tn|rich|msg|tr|translate|richText)$/.test(p.expression.getText())) return true; if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) break; if (ts.isCallExpression(p) && /className|cn|clsx/.test(p.expression.getText())) return true; } return false; };
  const visit = n => {
    if (ts.isJsxText(n) && !ok(n.text)) report(n, n.text);
    else if (ts.isJsxAttribute(n) && n.initializer && ts.isStringLiteral(n.initializer) && ATTRS.has(n.name.getText()) && !ok(n.initializer.text)) report(n, `${n.name.getText()}="${n.initializer.text}"`);
    else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !ok(n.text) && /[a-z] [a-z]|^[A-Z][a-z]+$/.test(n.text)) {
      let p = n.parent, inJsxExpr = false;
      for (; p && !ts.isSourceFile(p); p = p.parent) { if (ts.isJsxExpression(p)) { inJsxExpr = true; break; } if (ts.isCallExpression(p) || ts.isJsxAttribute(p) && !ATTRS.has(p.name.getText())) break; }
      if (inJsxExpr && !inT(n) && !/^(data-|className|key|href|type|id|value|name|to|variant)/.test(n.parent?.name?.getText?.() ?? "")) report(n, `"${n.text}"`);
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
}
console.log(`${found} candidates`);
process.exit(found ? 1 : 0);
