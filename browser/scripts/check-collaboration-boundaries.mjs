import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "src/collaboration");
const forbidden = /\\bICARE\\b|assistant-icare/i;
for (const name of (await readdir(source)).filter(name => name.endsWith(".js"))) {
  const content = await readFile(path.join(source, name), "utf8");
  if (forbidden.test(content)) throw new Error("Le cœur de collaboration dépend du produit ICARE : " + name);
}
console.log("Collaboration core is product-independent.");
