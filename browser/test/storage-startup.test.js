import test from "node:test";
import assert from "node:assert/strict";
import { initializeProductStorage } from "../src/storage/initialize.js";

test("initializes a generic product without a product extension", async () => {
  const db = { close() {} };
  const result = await initializeProductStorage({
    product: { id: "org.ric.other-product" },
    openDatabase: async () => db
  });
  assert.equal(result.db, db);
  assert.equal(result.recovery.status, "not-required");
  assert.deepEqual(result.preferences, { themeCopied: false, navigationCopied: false });
});

test("delegates product-owned recovery to a versioned extension", async () => {
  const db = { close() {} };
  let received;
  const result = await initializeProductStorage({
    product: { id: "org.ric.assistant-icare" },
    openDatabase: async () => db,
    productExtension: {
      apiVersion: 1,
      initializeStorage: async input => {
        received = input;
        return {
          recovery: { status: "migrated", counts: { projects: 2, turns: 3 } },
          preferences: { themeCopied: true, navigationCopied: false }
        };
      }
    }
  });
  assert.deepEqual(received, { product: { id: "org.ric.assistant-icare" }, db });
  assert.equal(result.db, db);
  assert.equal(result.recovery.status, "migrated");
  assert.deepEqual(result.preferences, { themeCopied: true, navigationCopied: false });
});

test("reports product extension failures and closes the opened database", async () => {
  let closed = false;
  const result = await initializeProductStorage({
    product: { id: "org.ric.assistant-icare" },
    openDatabase: async () => ({ close: () => { closed = true; } }),
    productExtension: { apiVersion: 1, initializeStorage: async () => { throw new Error("Conflit de stockage cible."); } }
  });
  assert.equal(result.db, null);
  assert.equal(result.recovery.status, "error");
  assert.match(result.recovery.message, /Conflit de stockage cible/);
  assert.equal(closed, true);
});

test("rejects extensions with an unsupported or malformed API version", async () => {
  for (const productExtension of [
    {},
    { apiVersion: 2, initializeStorage: async () => ({}) },
    { apiVersion: 1, initializeStorage: true }
  ]) {
    let closed = false;
    await assert.rejects(
      initializeProductStorage({
        product: { id: "org.ric.assistant-icare" },
        openDatabase: async () => ({ close: () => { closed = true; } }),
        productExtension
      }),
      /API de stockage pAIllasse v1/
    );
    assert.equal(closed, true);
  }
});
