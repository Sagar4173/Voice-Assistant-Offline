import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  loadManifest,
  resolveTier,
  tierUrl,
  sourceUrl,
  validateManifest,
} from "../scripts/models-lib.mjs";

const repoRoot = path.join(import.meta.dirname, "..");
const manifestPath = path.join(repoRoot, "models", "manifest.json");
const workerSource = fs.readFileSync(
  path.join(repoRoot, "public", "workers", "llm-worker.js"),
  "utf8",
);

const PACKAGE = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
);

function workerConstants() {
  const grab = (re, label) => {
    const match = workerSource.match(re);
    assert.ok(match, `${label} not found in llm-worker.js`);
    return match[1];
  };
  return {
    modelId: grab(/const MODEL_ID = "([^"]+)";/, "MODEL_ID"),
    tier: grab(/const MODEL_TIER = "([^"]+)";/, "MODEL_TIER"),
    localModelPath: grab(/const LOCAL_MODEL_PATH = "([^"]+)";/, "LOCAL_MODEL_PATH"),
    files: JSON.parse(
      grab(/const MODEL_FILES = (\[[\s\S]*?\]);/, "MODEL_FILES").replace(/,\s*\]$/, "]"),
    ),
  };
}

test("manifest: lite tier is pinned to the approved model and revision", async () => {
  const manifest = await loadManifest();
  assert.equal(manifest.defaultTier, "lite");
  assert.equal(manifest.transformersVersion, "2.17.2");
  assert.equal(manifest.localModelPath, "/models/");

  const lite = resolveTier(manifest, "lite");
  assert.equal(lite.modelId, "Xenova/flan-t5-small");
  assert.equal(lite.revision, "311454e83bc784267fd7eef5940ee854144abbec");
  assert.equal(lite.pipeline, "text2text-generation");
  assert.equal(lite.installable, true);
});

test("manifest: the Lite download is exactly the six files 2.17.2 requests", async () => {
  const manifest = await loadManifest();
  const lite = resolveTier(manifest, "lite");

  const paths = lite.files.map((f) => f.path).sort();
  assert.deepEqual(paths, [
    "config.json",
    "generation_config.json",
    "onnx/decoder_model_merged_quantized.onnx",
    "onnx/encoder_model_quantized.onnx",
    "tokenizer.json",
    "tokenizer_config.json",
  ]);

  for (const file of lite.files) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/, `${file.path} sha256`);
    assert.ok(file.bytes > 0, `${file.path} size`);
  }

  const onnx = lite.files.filter((f) => f.path.endsWith(".onnx"));
  assert.equal(onnx.length, 2, "encoder + merged decoder only");
  assert.ok(
    onnx.every((f) => f.path.includes("_quantized")),
    "2.17.2 appends _quantized, so unquantized paths must not be listed",
  );
});

test("manifest: sizes are self-consistent and match the audited download", async () => {
  const manifest = await loadManifest();
  const lite = resolveTier(manifest, "lite");
  const summed = lite.files.reduce((sum, file) => sum + file.bytes, 0);

  assert.equal(lite.totalBytes, summed, "totalBytes must equal the sum of file sizes");
  assert.equal(summed, 97_524_650, "Lite download size changed; update the audit record");

  // Sizes published for the pinned revision (HF tree metadata).
  const expected = new Map([
    ["config.json", 1532],
    ["generation_config.json", 147],
    ["tokenizer.json", 2422164],
    ["tokenizer_config.json", 2349],
    ["onnx/encoder_model_quantized.onnx", 35759127],
    ["onnx/decoder_model_merged_quantized.onnx", 59339331],
  ]);
  for (const file of lite.files) {
    assert.equal(file.bytes, expected.get(file.path), `${file.path} size changed`);
  }
});

test("manifest: provenance records upstream license and conversion", async () => {
  const manifest = await loadManifest();
  const lite = resolveTier(manifest, "lite");
  const { provenance } = lite;

  assert.equal(provenance.upstreamRepo, "google/flan-t5-small");
  assert.equal(provenance.upstreamLicense, "apache-2.0");
  assert.match(provenance.upstreamRevision, /^[0-9a-f]{40}$/);
  assert.equal(provenance.licenseFilePresent, false);
  assert.ok(provenance.licenseEvidence.length >= 2, "license evidence must be cited");
  assert.match(provenance.conversionNote, /int8|ONNX/i, "conversion must be stated");
});

test("manifest: the Standard model is excluded from installation", async () => {
  const manifest = await loadManifest();
  assert.equal(
    manifest.tiers.some((t) => t.modelId === "Xenova/flan-t5-base"),
    false,
    "Standard must not be an installable tier",
  );

  const standard = manifest.excluded.find((t) => t.tier === "standard");
  assert.ok(standard, "Standard must be documented under excluded");
  assert.equal(standard.installable, false);
  assert.match(standard.reason, /licens/i);

  assert.throws(() => resolveTier(manifest, "standard"), /excluded from installation/);
  assert.throws(() => resolveTier(manifest, "balanced"), /Unknown model tier/);
});

test("manifest: malformed manifests are rejected instead of half-verified", async () => {
  const base = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  const clone = () => JSON.parse(JSON.stringify(base));

  assert.throws(() => validateManifest({ ...clone(), manifestVersion: 2 }), /Unsupported/);
  assert.throws(
    () => validateManifest({ ...clone(), localModelPath: "models/" }),
    /absolute URL path/,
  );

  const noTrailingSlash = clone();
  noTrailingSlash.localModelPath = "/models";
  assert.throws(() => validateManifest(noTrailingSlash), /end with/);

  const badSha = clone();
  badSha.tiers[0].files[0].sha256 = "abc";
  assert.throws(() => validateManifest(badSha), /malformed sha256/);

  const shortRevision = clone();
  shortRevision.tiers[0].revision = "311454e8";
  assert.throws(() => validateManifest(shortRevision), /40-character/);

  const missingFile = clone();
  missingFile.tiers[0].files.pop();
  const validated = validateManifest(missingFile);
  assert.equal(validated.tiers[0].totalBytes, 97_524_650 - 59_339_331);
});

test("worker: model id, file list and path match the manifest", async () => {
  const manifest = await loadManifest();
  const lite = resolveTier(manifest, "lite");
  const worker = workerConstants();

  assert.equal(worker.modelId, lite.modelId);
  assert.equal(worker.tier, lite.tier);
  assert.equal(worker.localModelPath, manifest.localModelPath);
  assert.deepEqual(
    worker.files.slice().sort(),
    lite.files.map((f) => f.path).sort(),
    "the worker's preflight list must equal the manifest's file list",
  );

  const url = tierUrl(manifest, lite, lite.files[0]);
  assert.equal(url, "/models/Xenova/flan-t5-small/config.json");
});

test("worker: resolution is local-only", () => {
  assert.match(workerSource, /env\.allowLocalModels = true/);
  assert.match(workerSource, /env\.allowRemoteModels = false/);
  assert.match(workerSource, /env\.localModelPath = LOCAL_MODEL_PATH/);
  assert.doesNotMatch(workerSource, /allowRemoteModels = true/);
  assert.doesNotMatch(workerSource, /huggingface\.co/i, "the worker must never name a remote host");
  assert.doesNotMatch(workerSource, /LaMini/, "the non-commercial model must not be referenced");
  assert.doesNotMatch(workerSource, /FALLBACK_MODEL/, "no fallback model may be configured");
});

test("worker: reports coded errors instead of empty text", () => {
  assert.match(workerSource, /MODEL_NOT_INSTALLED/);
  assert.match(workerSource, /MODEL_CORRUPT/);
  assert.match(workerSource, /MODEL_LOAD_FAILED/);
  assert.match(workerSource, /code/);
  assert.match(workerSource, /npm run models:fetch/);
});

test("manifest: the model source URL is pinned to the revision", async () => {
  const manifest = await loadManifest();
  const lite = resolveTier(manifest, "lite");
  const decoder = lite.files.find((f) => f.path.endsWith(".onnx"));
  assert.equal(
    sourceUrl(lite, decoder),
    `https://huggingface.co/Xenova/flan-t5-small/resolve/${lite.revision}/${decoder.path}`,
  );
});

test("repository: git ignores every file type models:fetch writes under public/models/", async (t) => {
  let gitAvailable = true;
  try {
    execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: repoRoot, stdio: "ignore" });
  } catch {
    gitAvailable = false;
  }
  if (!gitAvailable) {
    t.skip("git not available in this environment");
    return;
  }

  // Ask git itself rather than re-implementing gitignore glob matching: the
  // answer must come from the real ignore rules, not from a test approximation.
  const checkIgnore = (relPath) => {
    const posix = relPath.split(path.sep).join("/");
    try {
      execFileSync("git", ["check-ignore", "-q", "--", posix], { cwd: repoRoot, stdio: "ignore" });
      return true;
    } catch (error) {
      if (error.status === 1) return false;
      throw error;
    }
  };

  const manifest = await loadManifest();
  const lite = resolveTier(manifest, "lite");
  const relativeTierDir = path.posix.join(
    "public",
    manifest.localModelPath.replace(/^\/+/, ""),
    lite.modelId,
  );

  // Every manifest file, plus the partial download it is written to first.
  const candidates = [];
  for (const file of lite.files) {
    candidates.push(`${relativeTierDir}/${file.path}`);
    candidates.push(`${relativeTierDir}/${file.path}.part`);
  }
  // Legacy assets that live beside the models.
  candidates.push("public/models/whisper-base.wasm", "public/models/tts-model.bin");

  for (const candidate of candidates) {
    assert.equal(checkIgnore(candidate), true, `${candidate} must be git-ignored`);
  }

  // The pinned manifest stays tracked, not ignored.
  assert.equal(checkIgnore("models/manifest.json"), false, "the manifest itself must be tracked");
});


test("package scripts expose the install and verify commands", () => {
  assert.equal(PACKAGE.scripts["models:fetch"], "node scripts/models-fetch.mjs");
  assert.equal(PACKAGE.scripts["models:verify"], "node scripts/models-verify.mjs");
  assert.equal(
    fs.existsSync(path.join(repoRoot, "models", "manifest.json")),
    true,
    "manifest must be a repo file, not generated into public/",
  );
});
