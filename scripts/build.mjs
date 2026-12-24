import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateProductConfig } from "../src/product-config.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = resolve(root, "public");
const output = resolve(root, "dist");
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const product = JSON.parse(await readFile(resolve(publicDir, "product.json"), "utf8"));
const validation = validateProductConfig(product, { runtimeVersion: pkg.version });
if (!validation.valid) throw new Error("Invalid product.json: " + validation.errors.join(" "));

const referencedResources = [...new Set([
  ...Object.values(product.resources || {}),
  ...(product.workflows || []).map(workflow => workflow.resource)
])];
for (const resource of referencedResources) {
  const path = resolve(publicDir, decodeURIComponent(resource));
  if (!path.startsWith(publicDir + "/")) throw new Error("Product resource escapes public/: " + resource);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new Error("Declared product resource is missing: " + resource);
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(publicDir, output, { recursive: true });
await cp(resolve(root, "src"), resolve(output, "src"), { recursive: true });

const encodedLogo = resolve(output, "assets/ric-logo.png.base64");
const logoBase64 = (await readFile(encodedLogo, "utf8")).replace(/\s+/g, "");
await writeFile(resolve(output, "assets/ric-logo.png"), Buffer.from(logoBase64, "base64"));
await rm(encodedLogo);

const buildId = process.env.PAILLASSE_BUILD_ID || "dev";
await writeFile(resolve(output, "version.js"),
  `self.PAILLASSE_VERSION = ${JSON.stringify(pkg.version)};\nself.PAILLASSE_BUILD_ID = ${JSON.stringify(buildId)};\n`);
await writeFile(resolve(output, "product-assets.js"),
  `self.PAILLASSE_PRODUCT_ASSETS = ${JSON.stringify(referencedResources)};\n`);
console.log(`Built pAIllasse ${pkg.version} (${buildId}) in dist/ with product ${product.product.id} and ${referencedResources.length} offline resources`);
