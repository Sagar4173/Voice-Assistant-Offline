import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function read(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

const recording = read("hooks/useVoiceRecording.ts");

test("the recording hook never logs raw microphone samples", () => {
  assert.doesNotMatch(recording, /rawSamples/);
  assert.doesNotMatch(
    recording,
    /Array\.from\(\s*(finalAudio|channelData|data|samples)\b/,
    "sample arrays must not be serialised into a log",
  );
  assert.doesNotMatch(
    recording,
    /\.slice\(0,\s*\d+\)\s*\)/,
    "no console payload may dump a slice of captured audio",
  );
});

test("useful aggregate diagnostics are retained", () => {
  const log = recording.match(/console\.log\("Audio processing debug:"[\s\S]*?\}\);/);
  assert.ok(log, "the aggregate debug log still exists");
  for (const field of [
    "originalSampleRate",
    "finalSampleRate",
    "duration",
    "originalSamples",
    "resampledSamples",
    "rawMax",
    "rawNonZero",
  ]) {
    assert.match(log[0], new RegExp(`\\b${field}\\b`), `${field} is reported`);
  }
});

test("transcript text is never logged", () => {
  for (const path of ["hooks/useVoiceRecording.ts", "components/SmartVoiceInput.tsx"]) {
    const source = read(path);
    assert.doesNotMatch(
      source,
      /console\.(log|info|debug|warn)\([^)]*JSON\.stringify\(\s*(transcript|text|result)/,
      `${path} must not log transcript text`,
    );
  }
});
