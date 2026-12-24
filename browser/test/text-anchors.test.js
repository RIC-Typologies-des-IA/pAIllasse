import test from "node:test";
import assert from "node:assert/strict";
import {
  createSectionAnchor,
  createTextAnchor,
  describeTextAnchor,
  parseMarkdownSections,
  resolveSectionAnchor,
  resolveTextAnchor
} from "../src/documents/text-anchors.js";

test("creates stable section identifiers and ignores headings inside fenced code", () => {
  const markdown = [
    "# Introduction {#intro}",
    "Texte.",
    "## Détail",
    "Plus de texte.",
    "```markdown",
    "# Ceci n'est pas une section",
    "```",
    "# Conclusion"
  ].join("\n");
  const sections = parseMarkdownSections(markdown);
  assert.deepEqual(sections.map(section => section.id), ["intro", "detail", "conclusion"]);
  assert.equal(sections[0].level, 1);
  assert.equal(sections[1].level, 2);
  assert.ok(sections[1].end < sections[2].end);
});

test("resolves section anchors after edits when the explicit section id is retained", () => {
  const original = "# Introduction\nTexte.\n## Détail {#details}\nAncien contenu.";
  const anchor = createSectionAnchor(original, "details");
  const updated = "# Introduction\nTexte modifié.\n## Détail actualisé {#details}\nNouveau contenu.";
  const resolved = resolveSectionAnchor(updated, anchor);
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.section.title, "Détail actualisé");
  assert.match(describeTextAnchor(anchor), /Détail/);
});

test("reports orphaned and ambiguous section anchors rather than guessing", () => {
  const anchor = { type: "section", sectionId: "removed", title: "Détail" };
  assert.equal(resolveSectionAnchor("# Introduction\n## Autre", anchor).status, "orphaned");
  assert.equal(resolveSectionAnchor("# Introduction\n## Détail\n## Détail", anchor).status, "ambiguous");
});

test("rebases text-range anchors using surrounding context and keeps legacy quote anchors", () => {
  const original = "Avant la phrase ciblée après le passage.";
  const start = original.indexOf("phrase ciblée");
  const anchor = createTextAnchor(original, start, start + "phrase ciblée".length);
  const updated = "Préambule. " + original;
  const resolved = resolveTextAnchor(updated, anchor);
  assert.equal(resolved.status, "resolved");
  assert.equal(updated.slice(resolved.start, resolved.end), "phrase ciblée");
  assert.equal(resolveTextAnchor("Un passage unique.", "passage").status, "resolved");
  assert.equal(resolveTextAnchor("mot et mot", "mot").status, "ambiguous");
  assert.equal(resolveTextAnchor("texte sans cible", anchor).status, "orphaned");
});
