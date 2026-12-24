import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  DATABASE_VERSION, openPaillasseDatabase, getProject, addOperation,
  listOperations, deleteProject
} from "../src/storage/indexeddb.js";

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}

test("upgrades an existing v1 database additively and preserves all existing records", async () => {
  const name = "paillasse-upgrade-" + crypto.randomUUID();
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    const projects = db.createObjectStore("projects", { keyPath: ["productId", "id"] });
    projects.createIndex("byProduct", "productId");
    const turns = db.createObjectStore("turns", { keyPath: ["productId", "id"] });
    turns.createIndex("byProduct", "productId");
    turns.createIndex("byProductProject", ["productId", "projectId"]);
    const settings = db.createObjectStore("settings", { keyPath: ["productId", "key"] });
    settings.createIndex("byProduct", "productId");
    settings.createIndex("byProductProject", ["productId", "projectId"]);
    db.createObjectStore("migrationMarkers", { keyPath: "id" });
  };
  const oldDb = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = oldDb.transaction(["projects", "turns", "settings"], "readwrite");
  tx.objectStore("projects").put({ productId: "org.ric.test", id: "p1", title: "Existing project" });
  tx.objectStore("turns").put({ productId: "org.ric.test", id: "t1", projectId: "p1", payload: "old turn" });
  tx.objectStore("settings").put({ productId: "org.ric.test", key: "setting", value: { preserved: true } });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
  oldDb.close();

  const upgraded = await openPaillasseDatabase({ name });
  try {
    assert.equal(DATABASE_VERSION, 2);
    assert.equal(upgraded.version, 2);
    assert.ok(upgraded.objectStoreNames.contains("operations"));
    assert.equal((await getProject(upgraded, "org.ric.test", "p1")).title, "Existing project");
    const read = upgraded.transaction(["turns", "settings"], "readonly");
    const turnRequest = read.objectStore("turns").get(["org.ric.test", "t1"]);
    const settingRequest = read.objectStore("settings").get(["org.ric.test", "setting"]);
    const [turn, setting] = await Promise.all([
      new Promise((resolve, reject) => { turnRequest.onsuccess = () => resolve(turnRequest.result); turnRequest.onerror = () => reject(turnRequest.error); }),
      new Promise((resolve, reject) => { settingRequest.onsuccess = () => resolve(settingRequest.result); settingRequest.onerror = () => reject(settingRequest.error); })
    ]);
    assert.equal(turn.payload, "old turn");
    assert.deepEqual(setting.value, { preserved: true });
  } finally {
    upgraded.close();
    await deleteDatabase(name);
  }
});

test("keeps operation journals isolated by product and project and removes them with the project", async () => {
  const name = "paillasse-ops-" + crypto.randomUUID();
  const db = await openPaillasseDatabase({ name });
  try {
    await addOperation(db, "org.ric.a", { opId: "op-1", projectId: "p1", type: "test", payload: 1 });
    await addOperation(db, "org.ric.a", { opId: "op-2", projectId: "p2", type: "test", payload: 2 });
    await addOperation(db, "org.ric.b", { opId: "op-1", projectId: "p1", type: "test", payload: 3 });
    assert.deepEqual((await listOperations(db, "org.ric.a", "p1")).map(x => x.payload), [1]);
    assert.deepEqual((await listOperations(db, "org.ric.b", "p1")).map(x => x.payload), [3]);
    await assert.rejects(() => addOperation(db, "org.ric.a", { opId: "op-1", projectId: "p1", type: "test", payload: 9 }));
    await deleteProject(db, "org.ric.a", "p1");
    assert.deepEqual(await listOperations(db, "org.ric.a", "p1"), []);
    assert.deepEqual((await listOperations(db, "org.ric.a", "p2")).map(x => x.payload), [2]);
  } finally {
    db.close();
    await deleteDatabase(name);
  }
});
