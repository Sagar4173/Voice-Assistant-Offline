// Shared model-manifest logic for scripts/models-fetch.mjs and scripts/models-verify.mjs.
// Weights are never committed: `public/models/**` is ignored except this manifest.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline as streamPipeline } from "node:stream/promises";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..");
export const MANIFEST_PATH = path.join(REPO_ROOT, "models", "manifest.json");
export const HUGGING_FACE_BASE = "https://huggingface.co";

/** Required keys per file entry; a typo here would silently weaken verification. */
const REQUIRED_FILE_KEYS = ["path", "bytes", "sha256"];

export async function loadManifest(manifestPath = MANIFEST_PATH) {
  const raw = await fs.readFile(manifestPath, "utf8");
  return validateManifest(JSON.parse(raw));
}

export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("Model manifest is not an object");
  }
  if (manifest.manifestVersion !== 1) {
    throw new Error(`Unsupported manifest version: ${manifest.manifestVersion}`);
  }
  if (typeof manifest.localModelPath !== "string" || !manifest.localModelPath.startsWith("/")) {
    throw new Error("localModelPath must be an absolute URL path");
  }
  if (!manifest.localModelPath.endsWith("/")) {
    throw new Error("localModelPath must end with '/' (Transformers.js concatenates it directly)");
  }
  if (!Array.isArray(manifest.tiers) || manifest.tiers.length === 0) {
    throw new Error("Manifest declares no model tiers");
  }

  const seen = new Set();
  for (const tier of manifest.tiers) {
    if (!tier.tier || !tier.modelId || !tier.revision) {
      throw new Error("Every tier needs tier, modelId and revision");
    }
    if (seen.has(tier.tier)) throw new Error(`Duplicate tier: ${tier.tier}`);
    seen.add(tier.tier);
    if (!Array.isArray(tier.files) || tier.files.length === 0) {
      throw new Error(`Tier ${tier.tier} declares no files`);
    }
    if (!/^[0-9a-f]{40}$/.test(tier.revision)) {
      throw new Error(`Tier ${tier.tier} revision must be a full 40-character commit sha`);
    }
    let total = 0;
    for (const file of tier.files) {
      for (const key of REQUIRED_FILE_KEYS) {
        if (file[key] === undefined) {
          throw new Error(`Tier ${tier.tier} file entry is missing ${key}`);
        }
      }
      if (!/^[0-9a-f]{64}$/.test(file.sha256)) {
        throw new Error(`Tier ${tier.tier} file ${file.path} has a malformed sha256`);
      }
      if (!Number.isInteger(file.bytes) || file.bytes <= 0) {
        throw new Error(`Tier ${tier.tier} file ${file.path} has an invalid size`);
      }
      total += file.bytes;
    }
    tier.totalBytes = total;
  }

  const defaultTier = manifest.tiers.find((t) => t.tier === manifest.defaultTier);
  if (!defaultTier) {
    throw new Error(`defaultTier ${manifest.defaultTier} is not declared`);
  }
  return manifest;
}

/** The tier models:fetch and models:verify act on; refuses non-installable tiers. */
export function resolveTier(manifest, tierName = manifest.defaultTier) {
  const tier = manifest.tiers.find((t) => t.tier === tierName);
  if (tier) {
    if (tier.installable === false) {
      throw new Error(`Tier ${tierName} is declared but not installable`);
    }
    return tier;
  }
  const excluded = (manifest.excluded || []).find((t) => t.tier === tierName);
  if (excluded) {
    throw new Error(
      `Tier ${tierName} (${excluded.modelId}) is excluded from installation: ${excluded.reason}`,
    );
  }
  throw new Error(`Unknown model tier: ${tierName}`);
}

/** Directory the tier's files live in, e.g. <repo>/public/models/Xenova/flan-t5-small */
export function tierDirectory(manifest, tier, root = REPO_ROOT) {
  return path.join(root, "public", manifest.localModelPath, tier.modelId);
}

/** Path Transformers.js asks the browser for, e.g. /models/Xenova/flan-t5-small/config.json */
export function tierUrl(manifest, tier, file) {
  return `${manifest.localModelPath}${tier.modelId}/${file.path}`;
}

export function sourceUrl(tier, file, base = HUGGING_FACE_BASE) {
  return `${base}/${tier.modelId}/resolve/${tier.revision}/${file.path}`;
}

export async function sha256File(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of (await fs.open(filePath)).createReadStream()) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

/**
 * Checks the tier's files on disk without touching the network.
 * `hash: false` compares sizes only (fast truncation check); `hash: true` also
 * recomputes SHA-256, which is what makes a partially written file fail.
 */
export async function verifyTier(manifest, tier, { root = REPO_ROOT, hash = true } = {}) {
  const dir = tierDirectory(manifest, tier, root);
  const results = [];

  for (const file of tier.files) {
    const filePath = path.join(dir, file.path);
    let stat = null;
    try {
      stat = await fs.stat(filePath);
    } catch {
      stat = null;
    }

    if (!stat) {
      results.push({ path: file.path, status: "missing", bytes: 0, expectedBytes: file.bytes });
      continue;
    }
    if (stat.size !== file.bytes) {
      results.push({
        path: file.path,
        status: "size-mismatch",
        bytes: stat.size,
        expectedBytes: file.bytes,
      });
      continue;
    }
    if (hash) {
      const actual = await sha256File(filePath);
      if (actual !== file.sha256) {
        results.push({
          path: file.path,
          status: "checksum-mismatch",
          bytes: stat.size,
          expectedBytes: file.bytes,
          expectedSha256: file.sha256,
          actualSha256: actual,
        });
        continue;
      }
    }
    results.push({ path: file.path, status: "ok", bytes: stat.size, expectedBytes: file.bytes });
  }

  const broken = results.filter((r) => r.status !== "ok");
  return {
    tier: tier.tier,
    modelId: tier.modelId,
    directory: dir,
    files: results,
    ok: broken.length === 0,
    missing: results.filter((r) => r.status === "missing").map((r) => r.path),
    corrupt: results
      .filter((r) => r.status !== "ok" && r.status !== "missing")
      .map((r) => r.path),
    totalBytes: tier.files.reduce((sum, f) => sum + f.bytes, 0),
  };
}

/**
 * Downloads the missing (or, with `force`, all) files into the tier directory.
 * Each file is streamed to `<name>.part`, hashed while writing, and only renamed
 * into place when the size and SHA-256 match the manifest — so a dropped
 * connection can never leave a file that later looks installed.
 */
export async function fetchTier(
  manifest,
  tier,
  {
    root = REPO_ROOT,
    force = false,
    base = HUGGING_FACE_BASE,
    fetchImpl = globalThis.fetch,
    log = () => {},
  } = {},
) {
  const dir = tierDirectory(manifest, tier, root);
  await fs.mkdir(dir, { recursive: true });
  const results = [];

  for (const file of tier.files) {
    const dest = path.join(dir, file.path);
    const before = await verifyTier(manifest, { ...tier, files: [file] }, { root });

    if (before.ok && !force) {
      log(`  skip    ${file.path} (already installed)`);
      results.push({ path: file.path, status: "present", bytes: file.bytes });
      continue;
    }

    const url = sourceUrl(tier, file, base);
    log(`  fetch   ${file.path} (${formatBytes(file.bytes)})`);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const partPath = `${dest}.part`;

    try {
      const response = await fetchImpl(url, { redirect: "follow" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      const hash = createHash("sha256");
      let written = 0;
      const source = Readable.fromWeb(response.body);
      source.on("data", (chunk) => {
        hash.update(chunk);
        written += chunk.length;
      });
      await streamPipeline(source, createWriteStream(partPath));
      const digest = hash.digest("hex");

      if (written !== file.bytes) {
        throw new Error(`size mismatch for ${file.path}: got ${written}, expected ${file.bytes}`);
      }
      if (digest !== file.sha256) {
        throw new Error(`sha256 mismatch for ${file.path}: got ${digest}, expected ${file.sha256}`);
      }
      await fs.rename(partPath, dest);
      results.push({ path: file.path, status: "fetched", bytes: written });
    } catch (error) {
      await fs.rm(partPath, { force: true });
      results.push({ path: file.path, status: "failed", error: error.message });
    }
  }

  const failed = results.filter((r) => r.status === "failed");
  return { tier: tier.tier, modelId: tier.modelId, directory: dir, files: results, ok: failed.length === 0, failed };
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

// Option schema, so parsing is the same for every option: a value option takes
// `--name value` or `--name=value`, a flag takes no value, aliases resolve here.
const OPTION_SPEC = {
  tier: { kind: "value" },
  force: { kind: "flag" },
  check: { kind: "flag" },
  report: { kind: "value" },
  help: { kind: "flag", aliases: ["h"] },
};

export function parseArgs(argv, spec = OPTION_SPEC) {
  const lookup = new Map();
  for (const [name, definition] of Object.entries(spec)) {
    lookup.set(name, { name, ...definition });
    for (const alias of definition.aliases ?? []) lookup.set(alias, { name, ...definition });
  }

  const options = {};
  for (const [name, definition] of Object.entries(spec)) {
    options[name] = definition.kind === "flag" ? false : null;
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("-")) throw new Error(`Unexpected argument: ${arg}`);

    const body = arg.replace(/^-{1,2}/, "");
    const separator = body.indexOf("=");
    const key = separator === -1 ? body : body.slice(0, separator);
    const inlineValue = separator === -1 ? null : body.slice(separator + 1);
    const definition = lookup.get(key);
    if (!definition) throw new Error(`Unknown argument: ${arg}`);

    if (definition.kind === "flag") {
      if (inlineValue !== null) throw new Error(`Option --${definition.name} takes no value`);
      options[definition.name] = true;
      continue;
    }

    const value = inlineValue ?? argv[++i];
    if (value === undefined || value === "" || value.startsWith("-")) {
      throw new Error(`Option --${definition.name} needs a value`);
    }
    options[definition.name] = value;
  }

  return options;
}
