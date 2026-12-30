import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  deleteProject,
  getProject,
  getSetting,
  listTurns,
  openPaillasseDatabase,
  putProject,
  putSetting,
  putTurn
} from "../src/storage/indexeddb.js";

let sequence = 0;
const unique = prefix => prefix + "-" + (++sequence);

test("isolates identical project identifiers by product and deletes only one product's data", async () => {
  const db = await openPaillasseDatabase({ name: unique("paillasse-browser") });
  const firstProduct = "org.ric.example-product";
  const otherProduct = "org.ric.other-product";
  await putProject(db, firstProduct, { id: "shared-id", title: "Produit A" });
  await putProject(db, otherProduct, { id: "shared-id", title: "Autre produit" });
  await putTurn(db, firstProduct, { id: "turn-1", projectId: "shared-id", createdAt: "2026-01-01" });
  await putSetting(db, firstProduct, "workspace:shared-id", { content: "Produit A" }, { projectId: "shared-id" });
  await putSetting(db, otherProduct, "workspace:shared-id", { content: "Autre produit" }, { projectId: "shared-id" });

  assert.equal((await getProject(db, firstProduct, "shared-id")).title, "Produit A");
  assert.equal((await getProject(db, otherProduct, "shared-id")).title, "Autre produit");
  await deleteProject(db, firstProduct, "shared-id");
  assert.equal(await getProject(db, firstProduct, "shared-id"), undefined);
  assert.equal((await getProject(db, otherProduct, "shared-id")).title, "Autre produit");
  assert.deepEqual(await listTurns(db, firstProduct, "shared-id"), []);
  assert.equal(await getSetting(db, firstProduct, "workspace:shared-id"), null);
  assert.equal((await getSetting(db, otherProduct, "workspace:shared-id")).content, "Autre produit");
  db.close();
});
