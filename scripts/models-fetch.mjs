#!/usr/bin/env node
// Installs the local Lite model into public/models/. Never runs automatically:
// the user invokes it, and nothing else in the app downloads weights.
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  fetchTier,
  formatBytes,
  loadManifest,
  parseArgs,
  resolveTier,
  tierDirectory,
  verifyTier,
} from "./models-lib.mjs";

const HELP = `Usage: node scripts/models-fetch.mjs [--tier lite|stt-lite] [--force] [--check]

  --tier <name>   which manifest tier to install (default: the manifest default)
                  lite      text generation model (Xenova/flan-t5-small)
                  stt-lite  speech-to-text model (Xenova/whisper-tiny.en)
  --force         re-download files that already verify against the manifest
  --check         verify only; download nothing
`;

export async function main(argv = process.argv.slice(2), io = { log: console.log, error: console.error }) {
  const options = parseArgs(argv);
  if (options.help) {
    io.log(HELP);
    return 0;
  }

  const manifest = await loadManifest();
  const tier = resolveTier(manifest, options.tier || manifest.defaultTier);

  io.log(`Model tier: ${tier.tier} (${tier.modelId} @ ${tier.revision})`);
  io.log(`Target:     ${path.relative(process.cwd(), tierDirectory(manifest, tier))}`);
  io.log(`Size:       ${formatBytes(tier.totalBytes)} across ${tier.files.length} files`);

  if (options.check) {
    const report = await verifyTier(manifest, tier);
    for (const file of report.files) {
      io.log(`  ${file.status.padEnd(16)} ${file.path}`);
    }
    io.log(report.ok ? "All files verified." : "Files missing or corrupt; run without --check to install.");
    return report.ok ? 0 : 1;
  }

  const report = await fetchTier(manifest, tier, { force: options.force, log: io.log });
  if (!report.ok) {
    io.error(`\nInstall failed for ${report.failed.length} file(s):`);
    for (const failure of report.failed) {
      io.error(`  ${failure.path}: ${failure.error}`);
    }
    return 1;
  }

  const verification = await verifyTier(manifest, tier);
  io.log(verification.ok ? "\nInstalled and verified." : "\nInstall finished but verification failed.");
  return verification.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`models:fetch failed: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
