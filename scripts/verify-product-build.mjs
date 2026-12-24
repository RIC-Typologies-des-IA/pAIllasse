import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = resolve(root, "dist");
const product = JSON.parse(await readFile(resolve(dist, "product.json"), "utf8"));
const manifest = JSON.parse(await readFile(resolve(dist, "manifest.webmanifest"), "utf8"));
const html = await readFile(resolve(dist, "index.html"), "utf8");
const theme = product.presentation?.theme || {};
const expectedTitle = `${product.product.name} — Laboratoire IA du RIC`;

assert.equal(manifest.name, expectedTitle);
assert.equal(manifest.short_name, product.product.shortName || product.product.name);
assert.equal(manifest.description, product.product.description);
assert.equal(manifest.theme_color, theme.ink || "#172b4d");
assert.equal(manifest.background_color, theme.background || "#f3f5f8");
assert.ok(html.includes(`<title>${expectedTitle}</title>`));
assert.ok(html.includes(`<strong id="shell-product-name">${product.product.name}</strong>`));
assert.ok(html.includes('src="./assets/ric-logo.png"'));
assert.ok(manifest.icons.some(icon => icon.src === "./assets/ric-logo.png"));

console.log(`Verified branded PWA build for ${product.product.id} (${product.product.name}).`);
