import { cp, mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateProductConfig } from "../src/product-config.js";
import { build as bundle } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = resolve(root, "public");
const productDir = resolve(root, process.env.PAILLASSE_PRODUCT_DIR || "public");
const productRoot = await realpath(productDir);
const output = resolve(root, "dist");
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const product = JSON.parse(await readFile(resolve(productRoot, "product.json"), "utf8"));
const validation = validateProductConfig(product, { runtimeVersion: pkg.version });
if (!validation.valid) throw new Error("Invalid product.json: " + validation.errors.join(" "));

const referencedResources = [...new Set([
  ...Object.values(product.resources || {}),
  ...(product.prompts || []).map(prompt => prompt.resource),
  ...(product.documents || []).map(document => document.resource),
  ...(product.workflows || []).map(workflow => workflow.resource)
])];
const productResourceFiles = [];
for (const resource of referencedResources) {
  const relativePath = decodeURIComponent(resource);
  const sourcePath = resolve(productRoot, relativePath);
  if (!sourcePath.startsWith(productRoot + sep)) throw new Error("Product resource escapes its product directory: " + resource);
  const realSourcePath = await realpath(sourcePath).catch(() => null);
  if (!realSourcePath || !realSourcePath.startsWith(productRoot + sep)) {
    throw new Error("Declared product resource is missing or escapes its product directory: " + resource);
  }
  const info = await stat(realSourcePath);
  if (!info.isFile()) throw new Error("Declared product resource is not a file: " + resource);
  productResourceFiles.push({ resource: relativePath, source: realSourcePath });
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(publicDir, output, { recursive: true });

if (productRoot !== await realpath(publicDir)) {
  await cp(resolve(productRoot, "product.json"), resolve(output, "product.json"));
  await rm(resolve(output, "resources"), { recursive: true, force: true });
  for (const resource of productResourceFiles) {
    const destination = resolve(output, resource.resource);
    if (!destination.startsWith(output + sep)) throw new Error("Product resource destination escapes dist/: " + resource.resource);
    await mkdir(dirname(destination), { recursive: true });
    await cp(resource.source, destination);
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

const theme = product.presentation?.theme || {};
const themeColor = theme.ink || "#172b4d";
const backgroundColor = theme.background || "#f3f5f8";
const browserTitle = `${product.product.name} — Laboratoire IA du RIC`;
const indexPath = resolve(output, "index.html");
let indexHtml = await readFile(indexPath, "utf8");
indexHtml = indexHtml
  .replace(/<meta name="theme-color" content="[^"]*">/, `<meta name="theme-color" content="${escapeHtml(themeColor)}">`)
  .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escapeHtml(product.product.description)}">`)
  .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(browserTitle)}</title>`)
  .replace(/<a class="brand" href="\.\/" id="brand-link" aria-label="[^"]*">/, `<a class="brand" href="./" id="brand-link" aria-label="Accueil ${escapeHtml(product.product.shortName || product.product.name)}">`)
  .replace(/<strong id="shell-product-name">[^<]*<\/strong>/, `<strong id="shell-product-name">${escapeHtml(product.product.name)}</strong>`)
  .replace(/<h1 id="product-name">[^<]*<\/h1>/, `<h1 id="product-name">${escapeHtml(product.product.name)}</h1>`)
  .replace(/<p id="product-tagline" class="tagline">[^<]*<\/p>/, `<p id="product-tagline" class="tagline">${escapeHtml(product.product.tagline || "")}</p>`)
  .replace(/<p id="product-description" class="description">[^<]*<\/p>/, `<p id="product-description" class="description">${escapeHtml(product.product.description)}</p>`);
await writeFile(indexPath, indexHtml);

const manifestPath = resolve(output, "manifest.webmanifest");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
manifest.name = browserTitle;
manifest.short_name = product.product.shortName || product.product.name;
manifest.description = product.product.description;
manifest.theme_color = themeColor;
manifest.background_color = backgroundColor;
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

await cp(resolve(root, "src"), resolve(output, "src"), { recursive: true });

await bundle({
  entryPoints: [resolve(root, "src/collaboration/index.js")],
  outfile: resolve(output, "collaboration.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  legalComments: "inline"
});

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
