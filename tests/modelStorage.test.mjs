import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const { readStorageStatus, requestPersistentStorage, UNKNOWN_STORAGE } = load(
  "utils/modelStorage.js",
);

test("storage: every number comes from the browser, and refusals are reported as unknown", async () => {
  const status = await readStorageStatus({
    storage: {
      async persisted() {
        return false;
      },
      async persist() {
        return false;
      },
      async estimate() {
        return { quota: 2_000_000_000, usage: 500_000_000 };
      },
    },
  });

  assert.equal(status.supported, true);
  assert.equal(status.persistAvailable, true);
  assert.equal(status.persisted, false);
  assert.equal(status.quota, 2_000_000_000);
  assert.equal(status.usage, 500_000_000);
  assert.equal(status.estimated, true);
  assert.equal(status.usageRatio, 0.25);
});

test("storage: a browser without the Storage API reports nothing instead of zeros", async () => {
  assert.deepEqual(await readStorageStatus(undefined), UNKNOWN_STORAGE);
  assert.deepEqual(await readStorageStatus({}), UNKNOWN_STORAGE);
});

test("storage: a refused estimate or persisted() stays null, not zero", async () => {
  const status = await readStorageStatus({
    storage: {
      async persisted() {
        throw new Error("denied");
      },
      async estimate() {
        throw new Error("denied");
      },
    },
  });

  assert.equal(status.supported, true);
  assert.equal(status.persisted, null);
  assert.equal(status.quota, null);
  assert.equal(status.usage, null);
  assert.equal(status.usageRatio, null);
  assert.equal(status.estimated, false, "a refused estimate is not an estimate");
});

test("storage: a zero quota does not produce a ratio", async () => {
  const status = await readStorageStatus({
    storage: {
      async estimate() {
        return { quota: 0, usage: 0 };
      },
    },
  });
  assert.equal(status.usageRatio, null);
  assert.equal(status.quota, 0);
});

test("storage: requesting persistence calls persist() once and re-reads the status", async () => {
  let persisted = false;
  let persistCalls = 0;
  const nav = {
    storage: {
      async persisted() {
        return persisted;
      },
      async persist() {
        persistCalls += 1;
        persisted = true;
        return true;
      },
      async estimate() {
        return { quota: 1000, usage: 100 };
      },
    },
  };

  const status = await requestPersistentStorage(nav);
  assert.equal(persistCalls, 1);
  assert.equal(status.persisted, true, "the granted state is what the UI reports");
  assert.equal(status.usageRatio, 0.1);
});

test("storage: requesting persistence where the API is missing does not throw", async () => {
  const status = await requestPersistentStorage({ storage: {} });
  assert.equal(status.supported, true);
  assert.equal(status.persistAvailable, false);
  assert.equal(status.persisted, null);

  assert.deepEqual(await requestPersistentStorage(undefined), UNKNOWN_STORAGE);
});
