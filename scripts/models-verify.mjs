#!/usr/bin/env node
// Verifies the installed local model against models/manifest.json without any
// network access: size and SHA-256 for every required file. This is the
// evaluation gate for the Lite tier — `--report <path>` records the result.
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadManifest, parseArgs, resolveTier, tierDirectory, verifyTier } from "./models-lib.mjs";

const HELP = `Usage: node scripts/models-verify.mjs [--tier lite|stt-lite] [--report <file>]

  --tier <name>    which manifest tier to verify (default: the manifest default)
                   lite      text generation model (Xenova/flan-t5-small)
                   stt-lite  speech-to-text model (Xenova/whisper-tiny.en)
  --report <file>  write the verification result as JSON to <file>
`;

function buildReport(manifest, tier, report) {
  const failures = [
    ...report.missing.map((file) => `missing: ${file}`),
    ...report.corrupt.map((file) => `corrupt: ${file}`),
  ];

  return {
    generatedAt: new Date().toISOString(),
    manifestVersion: manifest.manifestVersion,
    transformersVersion: manifest.transformersVersion,
    tier: {
      tier: tier.tier,
      modelId: tier.modelId,
      revision: tier.revision,
      quantization: tier.quantization,
      expectedBytes: report.totalBytes,
    },
    gate: {
      name: `${tier.tier}-model-installed-and-verified`,
      criteria: "every manifest file present, exact byte size, matching SHA-256",
      passed: report.ok,
      failures,
    },
    files: report.files,
    environment: { node: process.version, platform: process.platform, arch: process.arch },
  };
}

export async function main(argv = process.argv.slice(2), io = { log: console.log, error: console.error }) {
  const options = parseArgs(argv);
  if (options.help) {
    io.log(HELP);
    return 0;
  }

  const manifest = await loadManifest();
  const tier = resolveTier(manifest, options.tier || manifest.defaultTier);
  const report = await verifyTier(manifest, tier);

  io.log(`Model tier: ${tier.tier} (${tier.modelId} @ ${tier.revision})`);
  io.log(`Directory:  ${path.relative(process.cwd(), tierDirectory(manifest, tier))}\n`);
  for (const file of report.files) {
    io.log(`  ${file.status.padEnd(16)} ${file.path} (${file.bytes}/${file.expectedBytes} bytes)`);
  }

  if (options.report) {
    const reportPath = path.resolve(options.report);
    await fs.mkdir(path.dirname(reportPath), { recursive: true });
    await fs.writeFile(reportPath, `${JSON.stringify(buildReport(manifest, tier, report), null, 2)}\n`);
    io.log(`\nReport written to ${path.relative(process.cwd(), reportPath)}`);
  }

  if (report.ok) {
    io.log("\nAll files present and matching the manifest.");
    return 0;
  }
  if (report.missing.length > 0) {
    io.error(`\nMissing: ${report.missing.join(", ")} — run \`npm run models:fetch\`.`);
  }
  if (report.corrupt.length > 0) {
    io.error(`Corrupt: ${report.corrupt.join(", ")} — run \`npm run models:fetch -- --force\`.`);
  }
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`models:verify failed: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
