import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  fetchTier,
  formatBytes,
  parseArgs,
  resolveTier,
  sha256File,
  tierDirectory,
  verifyTier,
} from "../scripts/models-lib.mjs";
import { main as verifyMain } from "../scripts/models-verify.mjs";
import { main as fetchMain } from "../scripts/models-fetch.mjs";

import { Readable } from "node:stream";

const MODEL_ID = "Test/tiny-model";
const REVISION = "a".repeat(40);

const bodies = {
  "config.json": Buffer.from('{"model_type":"t5","d_model":16}'),
  "tokenizer_config.json": Buffer.from('{"model_max_length":512}'),
  "onnx/encoder_model_quantized.onnx": crypto.randomBytes(4096),
  "onnx/decoder_model_merged_quantized.onnx": crypto.randomBytes(8192),
};

function buildManifest() {
  const files = Object.entries(bodies).map(([filePath, body]) => ({
    path: filePath,
    bytes: body.length,
    sha256: crypto.createHash("sha256").update(body).digest("hex"),
  }));
  return {
    manifestVersion: 1,
    transformersVersion: "2.17.2",
    localModelPath: "/models/",
    defaultTier: "lite",
    tiers: [{ tier: "lite", label: "Test", installable: true, modelId: MODEL_ID, revision: REVISION, files }],
    excluded: [
      {
        tier: "standard",
        installable: false,
        modelId: "Xenova/flan-t5-base",
        revision: "b".repeat(40),
        reason: "Licensing provenance unresolved",
      },
    ],
  };
}

/** Serves the model files, with per-test override of a single path. */
async function startServer() {
  const state = { override: null, requests: [] };

  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url);
    state.requests.push(url);
    const prefix = `/${MODEL_ID}/resolve/${REVISION}/`;
    if (!url.startsWith(prefix)) {
      res.writeHead(404).end("not found");
      return;
    }
    const file = url.slice(prefix.length);
    if (state.override?.file === file) {
      const { status = 200, body } = state.override;
      res.writeHead(status).end(body ?? "");
      return;
    }
    const body = bodies[file];
    if (!body) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-length": body.length }).end(body);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function nodeFetch(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          body: Readable.toWeb(res),
        });
      })
      .on("error", reject);
  });
}

async function makeRoot() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "models-install-"));
  return root;
}

const silent = { log() {}, error() {} };

test("install: downloads every file once, verifies it and lands it on disk", async (t) => {
  const server = await startServer();
  const root = await makeRoot();
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const manifest = buildManifest();
  const tier = resolveTier(manifest, "lite");

  const report = await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch });
  assert.equal(report.ok, true, JSON.stringify(report.failed));
  assert.deepEqual(
    report.files.map((f) => f.status),
    ["fetched", "fetched", "fetched", "fetched"],
  );

  for (const [filePath, body] of Object.entries(bodies)) {
    const dest = path.join(tierDirectory(manifest, tier, root), filePath);
    const written = await fs.readFile(dest);
    assert.deepEqual(written, body, `${filePath} content must match the manifest hash`);
    assert.equal(await sha256File(dest), crypto.createHash("sha256").update(body).digest("hex"));
  }

  const verification = await verifyTier(manifest, tier, { root });
  assert.equal(verification.ok, true);
  assert.equal(verification.corrupt.length, 0);
  assert.equal(verification.missing.length, 0);

  // Nothing but the four files may be left behind (no .part, no temp).
  const onDisk = (await fs.readdir(path.join(tierDirectory(manifest, tier, root), "onnx"))).sort();
  assert.deepEqual(onDisk, [
    "decoder_model_merged_quantized.onnx",
    "encoder_model_quantized.onnx",
  ]);
});

test("install: a second run re-downloads nothing that already verifies", async (t) => {
  const server = await startServer();
  const root = await makeRoot();
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const manifest = buildManifest();
  const tier = resolveTier(manifest, "lite");

  await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch });
  const before = server.state.requests.length;

  const report = await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch });
  assert.equal(report.ok, true);
  assert.deepEqual(
    report.files.map((f) => f.status),
    ["present", "present", "present", "present"],
  );
  assert.equal(server.state.requests.length, before, "an installed model must not be re-fetched");

  // --force is the only way to re-download.
  await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch, force: true });
  assert.equal(server.state.requests.length, before * 2);
});

test("install: a flipped byte is reported as corrupt and repaired", async (t) => {
  const server = await startServer();
  const root = await makeRoot();
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const manifest = buildManifest();
  const tier = resolveTier(manifest, "lite");
  await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch });

  const target = path.join(
    tierDirectory(manifest, tier, root),
    "onnx/decoder_model_merged_quantized.onnx",
  );
  const bytes = await fs.readFile(target);
  bytes[0] ^= 0xff;
  await fs.writeFile(target, bytes);

  const broken = await verifyTier(manifest, tier, { root });
  assert.equal(broken.ok, false);
  assert.deepEqual(broken.corrupt, ["onnx/decoder_model_merged_quantized.onnx"]);
  assert.equal(broken.files.find((f) => f.status === "checksum-mismatch").status, "checksum-mismatch");

  const repaired = await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch });
  assert.equal(repaired.ok, true);
  assert.equal(
    repaired.files.find((f) => f.path === "onnx/decoder_model_merged_quantized.onnx").status,
    "fetched",
    "only the corrupt file is fetched again",
  );
  assert.equal((await verifyTier(manifest, tier, { root })).ok, true);
});

test("install: a truncated file is caught by the size check", async (t) => {
  const server = await startServer();
  const root = await makeRoot();
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const manifest = buildManifest();
  const tier = resolveTier(manifest, "lite");
  await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch });

  const target = path.join(tierDirectory(manifest, tier, root), "tokenizer_config.json");
  const full = await fs.readFile(target);
  await fs.writeFile(target, full.subarray(0, full.length - 3));

  const report = await verifyTier(manifest, tier, { root, hash: false });
  assert.equal(report.ok, false);
  assert.deepEqual(report.corrupt, ["tokenizer_config.json"]);
  assert.equal(report.files.find((f) => f.path === "tokenizer_config.json").status, "size-mismatch");
});

test("install: content that does not match the manifest is refused and leaves no file", async (t) => {
  const server = await startServer();
  const root = await makeRoot();
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const manifest = buildManifest();
  const tier = resolveTier(manifest, "lite");
  server.state.override = { file: "onnx/encoder_model_quantized.onnx", body: "not the real bytes" };

  const report = await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch });
  assert.equal(report.ok, false);
  const failure = report.failed.find((f) => f.path === "onnx/encoder_model_quantized.onnx");
  assert.match(failure.error, /sha256 mismatch|size mismatch/);

  const dir = tierDirectory(manifest, tier, root);
  const onnxDir = await fs.readdir(path.join(dir, "onnx")).catch(() => []);
  assert.equal(
    onnxDir.some((name) => name.includes("encoder_model_quantized")),
    false,
    "a rejected download must not be left in place, even as .part",
  );
  assert.equal((await verifyTier(manifest, tier, { root })).ok, false);
});

test("install: server errors fail the install instead of writing a broken model", async (t) => {
  const server = await startServer();
  const root = await makeRoot();
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const manifest = buildManifest();
  const tier = resolveTier(manifest, "lite");
  server.state.override = { file: "config.json", status: 500 };

  const report = await fetchTier(manifest, tier, { root, base: server.base, fetchImpl: nodeFetch });
  assert.equal(report.ok, false);
  assert.match(report.failed[0].error, /HTTP 500/);
  assert.equal((await verifyTier(manifest, tier, { root })).missing.includes("config.json"), true);
});

test("install: non-installable tiers cannot be fetched by any script", async (t) => {
  const root = await makeRoot();
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  await assert.rejects(fetchMain(["--tier", "standard"], silent), /excluded from installation/);
  await assert.rejects(verifyMain(["--tier", "standard"], silent), /excluded from installation/);
  assert.throws(() => parseArgs(["--nope"]), /Unknown argument/);
  assert.equal(formatBytes(97_524_650), "93.0 MiB");
});

test("cli: option parsing is schema-driven for every option", () => {
  assert.deepEqual(parseArgs([]), { tier: null, force: false, check: false, report: null, help: false });
  assert.deepEqual(parseArgs(["--tier", "lite", "--force"]), {
    tier: "lite",
    force: true,
    check: false,
    report: null,
    help: false,
  });
  assert.deepEqual(parseArgs(["--tier=lite", "-h", "--report=out/model.json"]), {
    tier: "lite",
    force: false,
    check: false,
    report: "out/model.json",
    help: true,
  });

  assert.throws(() => parseArgs(["--force=1"]), /takes no value/);
  assert.throws(() => parseArgs(["--tier"]), /needs a value/);
  assert.throws(() => parseArgs(["--tier", "--check"]), /needs a value/);
  assert.throws(() => parseArgs(["lite"]), /Unexpected argument/);
  assert.throws(() => parseArgs(["--tier", "lite"], { force: { kind: "flag" } }), /Unknown argument/);
});
