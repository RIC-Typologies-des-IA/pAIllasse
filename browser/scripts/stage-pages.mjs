import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

for (const name of [
  "index.html", "styles.css", "app.bundle.js", "collaboration.bundle.js",
  "sw.js", "version.js", "manifest.webmanifest", "product.json",
  "product.schema.json", "ric-logo.png", "ric-logo.svg"
]) {
  await cp(path.join(root, name), path.join(dist, name));
}
await cp(path.join(root, "src"), path.join(dist, "src"), { recursive: true });
console.log("GitHub Pages site staged:", dist);
