import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import path from "node:path";

import { readSnapshot, writeSnapshot } from "../src/lib/snapshot-cache.ts";

function installMockStorage() {
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v));
      },
      removeItem: (k) => {
        store.delete(k);
      },
    },
  };
  return store;
}

test("snapshot-cache returns null safely during SSR without window", () => {
  delete globalThis.window;
  assert.equal(readSnapshot("missing"), null);
  assert.doesNotThrow(() => writeSnapshot("missing", { ok: true }));
});

test("snapshot-cache round-trips fresh payloads and evicts expired entries", () => {
  const store = installMockStorage();
  writeSnapshot("meta:delhi-ncr", { slug: "delhi-ncr", zones: 3134 });
  assert.deepEqual(readSnapshot("meta:delhi-ncr", 60_000), {
    slug: "delhi-ncr",
    zones: 3134,
  });

  // Backdate entry past maxAgeMs
  store.set(
    "ds_snap_v1:meta:delhi-ncr",
    JSON.stringify({ at: Date.now() - 120_000, data: { stale: true } }),
  );
  assert.equal(readSnapshot("meta:delhi-ncr", 60_000), null);
  assert.equal(store.has("ds_snap_v1:meta:delhi-ncr"), false);
});

test("snapshot-cache tolerates corrupt JSON and quota errors", () => {
  const store = installMockStorage();
  store.set("ds_snap_v1:broken", "{not-json");
  assert.equal(readSnapshot("broken"), null);

  globalThis.window.localStorage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  assert.doesNotThrow(() => writeSnapshot("big", { data: "x" }));
});

test("api client uses only short canonical endpoints (no legacy aliases)", () => {
  const apiSource = readFileSync(
    path.resolve(import.meta.dirname, "../src/lib/api.ts"),
    "utf8",
  );
  for (const legacy of [
    "/zones/simulate",
    "/simulate-2d",
    "/micro-drains",
    "/flow-paths",
    "/sar-flood-mask",
    "/data-sources",
    "/incidents/report",
    "/terrain-patch",
    "/scenarios/compare",
    "/depth-flood",
    "/basins/registry",
  ]) {
    assert.equal(
      apiSource.includes(legacy),
      false,
      `api.ts should not reference removed legacy path ${legacy}`,
    );
  }
});

test("studio pages exist for all advertised routes", () => {
  const appDir = path.resolve(import.meta.dirname, "../src/app");
  for (const rel of [
    "page.tsx",
    "(studio)/map/page.tsx",
    "(studio)/hotspots/page.tsx",
    "(studio)/zone/page.tsx",
    "(studio)/compare/page.tsx",
    "(studio)/alerts/page.tsx",
    "(studio)/incidents/page.tsx",
    "(studio)/screener/page.tsx",
    "(studio)/impact/page.tsx",
    "(studio)/about/page.tsx",
  ]) {
    const content = readFileSync(path.join(appDir, rel), "utf8");
    assert.ok(content.length > 0, `Expected non-empty route file ${rel}`);
  }
});

test("all TSX buttons specify an explicit type attribute", () => {
  const srcRoot = path.resolve(import.meta.dirname, "../src");
  const walk = (dir) =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : full.endsWith(".tsx") ? [full] : [];
    });
  for (const file of walk(srcRoot)) {
    const content = readFileSync(file, "utf8");
    for (const match of content.matchAll(/<button\b[^>]*>/gs)) {
      assert.match(match[0], /\btype=/, `Missing type= on <button> in ${path.relative(srcRoot, file)}`);
    }
  }
});

test("landing and about pages avoid misleading Spatial AUC / Basins labels", () => {
  const landing = readFileSync(path.resolve(import.meta.dirname, "../src/app/page.tsx"), "utf8");
  const about = readFileSync(path.resolve(import.meta.dirname, "../src/app/(studio)/about/page.tsx"), "utf8");
  assert.equal(/Spatial AUC/i.test(landing), false, "Landing must not label in-sample ROC-AUC as Spatial AUC");
  assert.equal(/label:\s*"Basins"/.test(landing), false, "Landing must label flood zones as Flood Zones, not Basins");
  assert.match(about, /pr_auc/, "/about must display baseline PR-AUC");
  assert.equal(/calibrated_roc_auc\.toFixed\(3\)\}\*/.test(about), false, "/about headline must not be rewritten by calibration");
});
