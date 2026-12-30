import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "src/collaboration");
const marker = String.fromCharCode(73, 67, 65, 82, 69);
const forbidden = new RegExp("\\b" + marker + "\\b|assistant-" + marker, "i");
for (const name of (await readdir(source)).filter(name => name.endsWith(".js"))) {
  const content = await readFile(path.join(source, name), "utf8");
  if (forbidden.test(content)) throw new Error("Le cœur de collaboration dépend d'un produit spécialisé : " + name);
}
console.log("Collaboration core is product-independent.");
