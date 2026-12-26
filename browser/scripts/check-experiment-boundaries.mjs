import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = relative => readFile(path.join(root, relative), "utf8");
const model = await read("src/experiments/formal-model.js");
const store = await read("src/experiments/formal-store.js");
const product = await read("src/product-config.js");

const forbiddenDomainTerms = /\bICARE\b|assistant-icare/i;
if (forbiddenDomainTerms.test(model)) throw new Error("Le modèle expérimental pur contient une règle ou une dépendance propre à un produit.");
if (/\bimport\s/.test(model)) throw new Error("Le modèle expérimental pur ne doit pas dépendre d'un autre module.");
for (const api of ["window", "document", "indexedDB", "fetch(", "localStorage", "navigator"]) {
  if (model.includes(api)) throw new Error("Le modèle expérimental pur dépend d'une API hôte : " + api);
}
if (!store.includes('from "../storage/indexeddb.js"') || !store.includes('from "./formal-model.js"')) {
  throw new Error("L'adaptateur de persistance doit dépendre du modèle et du port de stockage uniquement.");
}
if (/from ["'][^"']*(?:ui|product-config|provider|collaboration)[^"']*["']/.test(store)) {
  throw new Error("L'adaptateur de persistance dépend d'une couche qui ne lui appartient pas.");
}
if (/from ["'][^"']*experiments\//.test(product)) {
  throw new Error("Le descripteur produit ne doit pas dépendre du moteur expérimental.");
}
console.log("Experiment domain, product descriptor, and persistence boundaries are respected.");
