import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const release = process.env.GITHUB_SHA;
if (release) {
  const version = release.slice(0, 12).replace(/[^a-f0-9]/gi, "");
  await writeFile(path.join(root, "version.js"), "self.PAILLASSE_VERSION = " + JSON.stringify(version) + ";\\n");
}
console.log("PWA cache version:", release ? release.slice(0, 12) : packageJson.version);
