import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { initializeProductStorage } from "../src/storage/initialize.js";
import { ICARE_PRODUCT_ID } from "../src/storage/legacy-icare-migration.js";

test("initializes generic products without invoking ICARE recovery", async () => {
  let migrationCalls = 0;
  let preferenceCalls = 0;
  const db = { close() {} };
  const result = await initializeProductStorage({
    product: { id: "org.ric.paillasse" },
    openDatabase: async () => db,
    migrateLegacy: async () => { migrationCalls += 1; },
    copyPreferences: () => { preferenceCalls += 1; }
  });
  assert.equal(result.db, db);
  assert.equal(result.recovery.status, "not-required");
  assert.equal(migrationCalls, 0);
  assert.equal(preferenceCalls, 0);
});

test("runs legacy recovery only for the ICARE product", async () => {
  const db = { close() {} };
  let migrationArgs;
  let preferenceArgs;
  const result = await initializeProductStorage({
    product: { id: ICARE_PRODUCT_ID },
    openDatabase: async () => db,
    migrateLegacy: async args => {
      migrationArgs = args;
      return { status: "migrated", counts: { projects: 2, turns: 3, settings: 4 } };
    },
    copyPreferences: (storage, productId) => {
      preferenceArgs = { storage, productId };
      return { themeCopied: true, navigationCopied: false };
    },
    localStorageImpl: { marker: true }
  });
  assert.equal(result.db, db);
  assert.equal(migrationArgs.targetDb, db);
  assert.equal(migrationArgs.productId, ICARE_PRODUCT_ID);
  assert.equal(preferenceArgs.productId, ICARE_PRODUCT_ID);
  assert.deepEqual(result.preferences, { themeCopied: true, navigationCopied: false });
  assert.equal(result.recovery.counts.projects, 2);
});

test("reports recovery failures and closes the opened database without deleting source data", async () => {
  let closed = false;
  const result = await initializeProductStorage({
    product: { id: ICARE_PRODUCT_ID },
    openDatabase: async () => ({ close: () => { closed = true; } }),
    migrateLegacy: async () => { throw new Error("Conflit de stockage cible."); },
    copyPreferences: () => { throw new Error("Should not be called"); }
  });
  assert.equal(result.db, null);
  assert.equal(result.recovery.status, "error");
  assert.match(result.recovery.message, /Conflit de stockage cible/);
  assert.equal(closed, true);
});
