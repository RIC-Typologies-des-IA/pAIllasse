import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const browserRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = path.join(browserRoot, "src");
const productMarker = String.fromCharCode(73, 67, 65, 82, 69).toLowerCase();
const forbidden = [
  new RegExp("\\b" + productMarker.toUpperCase() + "\\b", "i"),
  new RegExp(productMarker + "-browser", "i"),
  new RegExp("legacy-" + productMarker, "i"),
  new RegExp(productMarker.toUpperCase() + "_PRODUCT_ID", "i"),
  new RegExp("migrateLegacy" + productMarker[0].toUpperCase() + productMarker.slice(1) + "Database", "i"),
  new RegExp("restoreLegacy" + productMarker[0].toUpperCase() + productMarker.slice(1) + "Backup", "i"),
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
console.log("pAIllasse source boundary checked: no product-specific implementation references.");
