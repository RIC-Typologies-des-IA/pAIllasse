import test from "node:test";
import assert from "node:assert/strict";
import { createTextAnchor, resolveTextAnchor, describeTextAnchor } from "../src/text-annotations.js";

test("creates a durable text anchor with quote and surrounding context", () => {
  const anchor = createTextAnchor("The quick brown fox", 10, 15);
  assert.deepEqual(anchor, {
    version: 1, offsetEncoding: "utf-16", start: 10, end: 15,
    quote: "brown", prefix: "The quick ", suffix: " fox"
  });
});

test("does not create an anchor for an empty selection", () => {
  assert.equal(createTextAnchor("text", 2, 2), null);
});

test("resolves an unchanged anchor by its exact UTF-16 offsets", () => {
  const text = "A😀B";
  const anchor = createTextAnchor(text, 1, 3);
  assert.equal(anchor.quote, "😀");
  assert.deepEqual(resolveTextAnchor(text, anchor), { status: "resolved", start: 1, end: 3, exact: true });
});

test("reanchors a moved quote using its prefix and suffix", () => {
  const anchor = createTextAnchor("before target after", 7, 13);
  const result = resolveTextAnchor("inserted before target after", anchor);
  assert.equal(result.status, "resolved");
  assert.equal(result.start, 16);
  assert.equal(result.exact, false);
});

test("marks an anchor ambiguous when repeated quotes have equal context", () => {
  const result = resolveTextAnchor("target ... target", {
    version: 1, offsetEncoding: "utf-16", start: 100, end: 106, quote: "target", prefix: "", suffix: ""
  });
  assert.equal(result.status, "ambiguous");
});

test("marks an anchor orphaned when its quote no longer exists", () => {
  assert.deepEqual(resolveTextAnchor("replacement", {
    version: 1, offsetEncoding: "utf-16", start: 0, end: 6, quote: "target", prefix: "", suffix: ""
  }), { status: "orphaned" });
});

test("supports legacy string anchors and describes anchors for the UI", () => {
  assert.deepEqual(resolveTextAnchor("some selected text", "selected"), {
    status: "resolved", start: 5, end: 13
  });
  assert.equal(describeTextAnchor("selected"), "selected");
  assert.equal(describeTextAnchor({ quote: "selected", start: 5, end: 13 }), "« selected » (caractères 5–13)");
});
