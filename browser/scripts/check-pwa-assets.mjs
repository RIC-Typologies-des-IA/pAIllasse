import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const browserRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sw = await readFile(path.join(browserRoot, "sw.js"), "utf8");
const html = await readFile(path.join(browserRoot, "index.html"), "utf8");
const match = sw.match(/const FILES = \[([\s\S]*?)\];/);
if (!match) throw new Error("Le Service Worker ne déclare pas de liste FILES.");

const files = [...match[1].matchAll(/["']([^"']+)["']/g)].map(item => item[1]);
if (!files.length) throw new Error("La liste FILES du Service Worker est vide.");

for (const reference of files) {
  if (/^(?:https?:)?\/\//i.test(reference) || reference.startsWith("../")) {
    throw new Error("Ressource hors du périmètre PWA : " + reference);
  }
  const target = path.resolve(browserRoot, reference);
  if (target !== browserRoot && !target.startsWith(browserRoot + path.sep)) {
    throw new Error("Ressource en dehors du répertoire browser : " + reference);
  }
  try {
    await access(target);
  } catch {
    throw new Error("Ressource absente du cache initial du Service Worker : " + reference);
  }
}

for (const attribute of ["src", "href"]) {
  const pattern = new RegExp(attribute + '="([^"]+)"', "g");
  for (const [, reference] of html.matchAll(pattern)) {
    if (!reference.startsWith("./") || reference.includes("://")) continue;
    const target = path.resolve(browserRoot, reference);
    try {
      await access(target);
    } catch {
      throw new Error("Ressource HTML introuvable : " + reference);
    }
  }
}

const distRoot = path.join(browserRoot, "dist");
for (const reference of files) {
  try {
    await access(path.resolve(distRoot, reference));
  } catch {
    throw new Error("Ressource absente de l'artefact Pages : " + reference);
  }
}
let includesNodeModules = false;
try {
  await access(path.join(distRoot, "node_modules"));
  includesNodeModules = true;
} catch {
  // Absence attendue dans l'artefact statique.
}
if (includesNodeModules) throw new Error("L'artefact Pages ne doit pas embarquer node_modules.");
try { await access(path.join(distRoot, ".nojekyll")); } catch { throw new Error("Le marqueur .nojekyll manque dans l'artefact Pages."); }
console.log("PWA assets checked:", files.length, "· Pages artifact checked");

