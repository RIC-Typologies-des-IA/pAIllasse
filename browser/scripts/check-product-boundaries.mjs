import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const browserRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = path.join(browserRoot, "src");
const forbidden = [
  /\bICARE\b/i,
  /icare-browser/i,
  /legacy-icare/i,
  /ICARE_PRODUCT_ID/i,
  /migrateLegacyIcareDatabase/i,
  /restoreLegacyIcareBackup/i,
  /intention\s*\/\s*finalité/i
];

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(target));
    else if (entry.isFile() && /\.(?:js|mjs|ts|tsx)$/.test(entry.name)) files.push(target);
  }
  return files;
}

const violations = [];
for (const file of await sourceFiles(sourceRoot)) {
  const source = await readFile(file, "utf8");
  for (const pattern of forbidden) {
    const match = pattern.exec(source);
    if (match) violations.push(`${path.relative(browserRoot, file)}: forbidden product-specific token "${match[0]}"`);
  }
}
if (violations.length) {
  throw new Error("pAIllasse source contains product-specific knowledge:\n" + violations.join("\n"));
}
console.log("pAIllasse source boundary checked: no ICARE-specific implementation references.");
