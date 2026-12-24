import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "dist");
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(resolve(root, "public"), output, { recursive: true });
await cp(resolve(root, "src"), resolve(output, "src"), { recursive: true });

const encodedLogo = resolve(output, "assets/ric-logo.png.base64");
const logoBase64 = (await readFile(encodedLogo, "utf8")).replace(/\s+/g, "");
await writeFile(resolve(output, "assets/ric-logo.png"), Buffer.from(logoBase64, "base64"));
await rm(encodedLogo);

const buildId = process.env.PAILLASSE_BUILD_ID || "dev";
await writeFile(resolve(output, "version.js"),
  `self.PAILLASSE_VERSION = ${JSON.stringify(pkg.version)};\nself.PAILLASSE_BUILD_ID = ${JSON.stringify(buildId)};\n`);
console.log(`Built pAIllasse ${pkg.version} (${buildId}) in dist/`);
