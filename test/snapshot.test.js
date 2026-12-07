import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { snapshotMatchesCatalog } from "../worker/src/snapshot.js";

const { features } = JSON.parse(readFileSync(new URL("../docs/features.json", import.meta.url)));
const ids = features.map((feature) => feature.id);
const validIds = new Set(ids);
const body = (values) => JSON.stringify({ features: values.map((id) => ({ id })) });

test("a saved 100-capability ranking is invalidated by the catalog expansion", () => {
  assert.equal(snapshotMatchesCatalog(body(ids.slice(0, 100)), validIds), false);
  assert.equal(snapshotMatchesCatalog(body(ids), validIds), true);
  assert.equal(snapshotMatchesCatalog(body([...ids].reverse()), validIds), true);
});

test("snapshots with replaced IDs, duplicates or invalid content are recomputed", () => {
  assert.equal(snapshotMatchesCatalog(body([...ids.slice(1), 999]), validIds), false);
  assert.equal(snapshotMatchesCatalog(body([...ids.slice(1), ids[1]]), validIds), false);
  for (const invalid of ["", "{", "null", "{}", '{"features":null}']) {
    assert.equal(snapshotMatchesCatalog(invalid, validIds), false);
  }
});
