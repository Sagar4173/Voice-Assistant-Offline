import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  fetchTier,
  resolveTier,
  tierDirectory,
  validateManifest,
  verifyTier,
} from "../scripts/models-lib.mjs";

const repoRoot = path.join(import.meta.dirname, "..");
const manifestPath = path.join(repoRoot, "models", "manifest.json");
const workerSource = fs.readFileSync(path.join(repoRoot, "public", "workers", "stt-worker.js"), "utf8");
const swSource = fs.readFileSync(path.join(repoRoot, "public", "sw.js"), "utf8");

const manifest = validateManifest(JSON.parse(fs.readFileSync(manifestPath, "utf8")));
const sttTier = resolveTier(manifest, "stt-lite");

// The pinned revision, file set and ONNX checksums recorded by the P0-1 audit,
// kept here independently of the manifest so a wrong edit cannot pass by
// agreeing with itself. ONNX values are Hugging Face LFS OIDs, which are the
// file SHA-256 of the weights.
const AUDIT = {
  revision: "79fb389fc764e7c395bd330e9531d9d32ada7049",
  modelId: "Xenova/whisper-tiny.en",
  totalBytes: 42985755,
  files: {
    "config.json": 2202,
    "generation_config.json": 1590,
    "preprocessor_config.json": 339,
    "tokenizer.json": 2128494,
    "tokenizer_config.json": 835,
    "onnx/encoder_model_quantized.onnx": 10124913,
    "onnx/decoder_model_merged_quantized.onnx": 30727382,
  },
  onnxSha256: {
    "onnx/encoder_model_quantized.onnx": "8cc3c6f8563d1b3fbd2c5af9f64c2bed8b020bc593c402d1ef53b9f08fbf1b90",
    "onnx/decoder_model_merged_quantized.onnx": "dbb2e063b7fbc41d9803b9698f93ecb035c50cbb3fb87b56cb131e4a5eb99059",
  },
  // SHA-256 of the five JSON files, computed from the bytes served at the pinned revision.
  jsonSha256: {
    "config.json": "37a1073be00d19118c06557896c7c148598f4d8277edc0f5bc07c9f5554839f1",
    "generation_config.json": "132c95ba9db45f4498f2eab3fea7c1d6a174005010f8f6b7d20cfd5e9795996b",
    "preprocessor_config.json": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
    "tokenizer.json": "c6ee8f089220a5b1188f6426456772572671c6141ae007eecb83c6a8349f5deb",
    "tokenizer_config.json": "e082c1ad251541bf277967a703252cddd4bb37a71a43737e03d050c22ec08238",
  },
};

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "stt-model-"));
}

function webResponseFrom(buffer, status = 200) {
  return new Response(Readable.toWeb(Readable.from([buffer])), { status });
}

test("stt-lite manifest: declared with the pinned revision and English-only task", () => {
  assert.equal(sttTier.tier, "stt-lite");
  assert.equal(sttTier.installable, true);
  assert.equal(sttTier.modelId, AUDIT.modelId);
  assert.equal(sttTier.revision, AUDIT.revision);
  assert.match(sttTier.revision, /^[0-9a-f]{40}$/, "revision must be a full commit sha");
  assert.equal(sttTier.task, "automatic-speech-recognition");
  assert.equal(sttTier.language, "en", "the model is the English-only checkpoint");
  assert.equal(sttTier.quantization, "int8 dynamic (ONNX `_quantized`)");
});

test("stt-lite manifest: exactly the seven files Transformers.js 2.17.2 requests", () => {
  const paths = sttTier.files.map((file) => file.path).sort();
  assert.deepEqual(paths, Object.keys(AUDIT.files).sort());
  assert.equal(sttTier.files.length, 7);
  // The seq2seq contract: one encoder and the merged decoder, both quantized.
  assert.ok(paths.includes("onnx/encoder_model_quantized.onnx"));
  assert.ok(paths.includes("onnx/decoder_model_merged_quantized.onnx"));
  for (const file of sttTier.files) assert.equal(file.bytes, AUDIT.files[file.path], `${file.path} size`);
  assert.equal(sttTier.totalBytes, AUDIT.totalBytes);
});

test("stt-lite manifest: every hash is a real SHA-256, never a Git object id", () => {
  for (const file of sttTier.files) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/, `${file.path} sha256 must be 64 hex characters`);
    assert.notEqual(file.sha256.length, 40, `${file.path} looks like a Git blob id, not a SHA-256`);
    assert.notEqual(file.sha256, "0000000000000000000000000000000000000000000000000000000000000000");
  }
  for (const [file, sha] of Object.entries({ ...AUDIT.onnxSha256, ...AUDIT.jsonSha256 })) {
    assert.equal(sttTier.files.find((entry) => entry.path === file).sha256, sha, `${file} hash changed`);
  }
});

test("stt-lite manifest: license evidence and attribution are recorded", () => {
  const { provenance, attribution } = sttTier;
  assert.ok(provenance, "provenance block is required");
  assert.equal(provenance.upstreamRepo, "openai/whisper-tiny.en");
  assert.match(provenance.upstreamRevision, /^[0-9a-f]{40}$/);
  assert.equal(provenance.upstreamLicense, "apache-2.0");
  assert.equal(provenance.mirrorLicense, "apache-2.0");
  assert.equal(provenance.licenseFilePresent, false, "neither repository ships a LICENSE file");
  assert.ok(provenance.licenseEvidence.length >= 2);
  for (const evidence of provenance.licenseEvidence) {
    assert.match(evidence, /^https:\/\/huggingface\.co\//);
    assert.match(evidence, /apache-2\.0/);
  }
  assert.match(provenance.checksumSource, /LFS metadata/);
  assert.match(provenance.conversionNote, /quantiz/i);
  assert.match(attribution, /OpenAI/);
  assert.match(attribution, /Xenova/);
});

test("stt-lite: the worker's constants agree with the manifest and the service worker", () => {
  const modelId = workerSource.match(/const STT_MODEL = "([^"]+)";/);
  assert.ok(modelId, "STT_MODEL constant not found");
  assert.equal(modelId[1], sttTier.modelId);

  const revision = workerSource.match(/const MODEL_REVISION = "([^"]+)";/);
  assert.ok(revision, "MODEL_REVISION constant not found");
  assert.equal(revision[1], sttTier.revision.slice(0, 8));
  assert.match(workerSource, /const MODEL_CACHE = `voice-assistant-stt-models-\$\{MODEL_REVISION\}`;/);

  const declared = [...workerSource.matchAll(/\{ path: "([^"]+)", bytes: (\d+) \}/g)].map((match) => ({
    path: match[1],
    bytes: Number(match[2]),
  }));
  assert.deepEqual(
    declared.sort((a, b) => a.path.localeCompare(b.path)),
    sttTier.files.map((f) => ({ path: f.path, bytes: f.bytes })).sort((a, b) => a.path.localeCompare(b.path)),
    "the worker preflight must probe exactly the manifest's files",
  );

  const swRevision = swSource.match(/const STT_MODEL_REVISION = "([^"]+)";/);
  assert.ok(swRevision, "the service worker must key the speech cache by revision");
  assert.equal(swRevision[1], revision[1]);
  assert.match(swSource, /const STT_MODEL_CACHE_PREFIX = "voice-assistant-stt-models-";/);
  assert.match(swSource, /prefix: "\/models\/xenova\/whisper-tiny\.en\/", cache: STT_MODEL_CACHE/);
});

test("stt-lite manifest: verification reports missing and corrupt installs differently", async () => {
  const root = tmpRoot();
  const dir = tierDirectory(manifest, sttTier, root);
  fs.mkdirSync(path.join(dir, "onnx"), { recursive: true });

  const empty = await verifyTier(manifest, sttTier, { root });
  assert.equal(empty.ok, false);
  assert.equal(empty.missing.length, 7);
  assert.equal(empty.corrupt.length, 0);

  // Right size, wrong bytes: a truncated or damaged install, not a missing one.
  fs.writeFileSync(path.join(dir, "config.json"), Buffer.alloc(AUDIT.files["config.json"], 0));
  const damaged = await verifyTier(manifest, sttTier, { root });
  assert.equal(damaged.ok, false);
  assert.deepEqual(damaged.missing.includes("config.json"), false);
  assert.deepEqual(damaged.corrupt, ["config.json"]);
  const entry = damaged.files.find((file) => file.path === "config.json");
  assert.equal(entry.status, "checksum-mismatch");
  assert.equal(entry.bytes, entry.expectedBytes);
});

test("stt-lite download: a failed fetch never replaces an installed file and leaves no .part", async () => {
  const root = tmpRoot();
  const dir = tierDirectory(manifest, sttTier, root);
  fs.mkdirSync(dir, { recursive: true });
  const installed = path.join(dir, "config.json");
  fs.writeFileSync(installed, Buffer.from("known-good-install"));

  const report = await fetchTier(manifest, sttTier, {
    root,
    // Only the first file is attempted; a server error stops it immediately.
    fetchImpl: async () => webResponseFrom(Buffer.from(""), 500),
  });

  assert.equal(report.ok, false);
  assert.equal(report.failed.length, sttTier.files.length);
  assert.equal(fs.readFileSync(installed, "utf8"), "known-good-install", "the installed file must survive");
  assert.equal(fs.existsSync(`${installed}.part`), false, "a failed attempt must not leave a .part behind");
});

test("stt-lite download: a truncated body is rejected by the checksum and discarded", async () => {
  const root = tmpRoot();
  const dir = tierDirectory(manifest, sttTier, root);
  fs.mkdirSync(dir, { recursive: true });
  const installed = path.join(dir, "config.json");
  fs.writeFileSync(installed, Buffer.from("known-good-install"));

  const report = await fetchTier(manifest, sttTier, {
    root,
    force: true,
    // The right URL, a body that stops early: a dropped connection mid-download.
    fetchImpl: async () => webResponseFrom(Buffer.from('{"partial":'), 200),
  });

  const first = report.files.find((file) => file.path === "config.json");
  assert.equal(first.status, "failed");
  assert.match(first.error, /size mismatch|sha256 mismatch/);
  assert.equal(report.ok, false);
  assert.equal(fs.readFileSync(installed, "utf8"), "known-good-install");
  assert.equal(fs.existsSync(`${installed}.part`), false);
});
