import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load } from "./helpers.mjs";

const { describeEmptyTranscript, describeSttFailure, sttEngineForStatus } = load(
  "utils/sttMessages.js",
);

const ENGINE_STATUSES = ["ready", "loading", "idle", "initializing", "error", "fallback"];

test("the active engine is identifiable from the STT status", () => {
  assert.equal(sttEngineForStatus("fallback"), "web-speech");
  assert.equal(sttEngineForStatus("ready"), "whisper");
  assert.equal(sttEngineForStatus("error"), "whisper");
  assert.equal(sttEngineForStatus(undefined), "whisper");
});

test("an empty transcript names the engine that produced it", () => {
  const whisper = describeEmptyTranscript("ready");
  const webSpeech = describeEmptyTranscript("fallback");

  assert.notEqual(whisper, webSpeech, "the two engines must be distinguishable");
  assert.match(whisper, /Whisper/);
  assert.match(webSpeech, /Web Speech/);
});

test("an empty transcript is never reported as a success", () => {
  for (const status of ENGINE_STATUSES) {
    const message = describeEmptyTranscript(status);
    assert.doesNotMatch(
      message,
      /success|transcribed successfully|completed/i,
      `status "${status}" must not read as success`,
    );
    assert.match(message, /speech|Whisper|Web Speech|loading/i);
  }
});

test("a missing or failed model is explained differently from empty speech", () => {
  const failed = describeEmptyTranscript("error");
  const empty = describeEmptyTranscript("ready");
  const loading = describeEmptyTranscript("loading");

  assert.notEqual(failed, empty);
  assert.equal(loading, describeEmptyTranscript("initializing"));
  assert.match(failed, /could not be loaded/);
  assert.match(loading, /still loading/);
});

test("Whisper failures map from the worker's error code", () => {
  assert.equal(
    describeSttFailure({ code: "MODEL_NOT_READY" }, "whisper"),
    describeEmptyTranscript("loading"),
  );
  assert.match(describeSttFailure({ code: "MODEL_LOAD_FAILED" }, "whisper"), /could not be loaded/);
  assert.match(describeSttFailure({ code: "TRANSCRIPTION_FAILED" }, "whisper"), /could not transcribe/);
  assert.match(describeSttFailure({ message: "STT processing timeout" }, "whisper"), /took too long/);
});

test("Web Speech failures are explained per cause and stay distinct from Whisper", () => {
  const network = describeSttFailure({ message: "Speech recognition error: network" }, "web-speech");
  const noSpeech = describeSttFailure({ message: "No speech detected" }, "web-speech");
  const blocked = describeSttFailure({ message: "not-allowed" }, "web-speech");

  assert.match(network, /connection/i);
  assert.match(noSpeech, /did not hear any speech/);
  assert.match(blocked, /Microphone access was blocked/);
  assert.notEqual(network, noSpeech);

  const whisperNetwork = describeSttFailure({ message: "network" }, "whisper");
  assert.notEqual(whisperNetwork, network, "the engine must be visible in the message");
});

test("unknown failures fall back to a generic sentence per engine", () => {
  const whisper = describeSttFailure({ message: "kaboom" }, "whisper");
  const webSpeech = describeSttFailure({ message: "kaboom" }, "web-speech");

  assert.match(whisper, /local Whisper model could not transcribe/);
  assert.match(webSpeech, /Web Speech could not recognise speech/);
  assert.doesNotMatch(whisper, /kaboom/);
  assert.doesNotMatch(webSpeech, /kaboom/);
});

test("SmartVoiceInput shows these messages instead of the old ambiguous strings", () => {
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "components", "SmartVoiceInput.tsx"),
    "utf8",
  );

  assert.match(source, /describeEmptyTranscript\(/, "empty results must be explained per engine");
  assert.match(source, /describeSttFailure\(/, "failures must be explained per engine");
  assert.doesNotMatch(source, /"No speech detected\. Please try again\."/);
  assert.doesNotMatch(source, /Speech engine is not ready yet/);
  assert.doesNotMatch(source, /Web Speech API: \$\{/, "raw engine errors must not be shown");
});

test("messages never leak internal codes, stack traces or raw audio details", () => {
  const failures = [
    { code: "MODEL_LOAD_FAILED" },
    { code: "TRANSCRIPTION_FAILED" },
    { code: "STT_TIMEOUT" },
    { message: "Error: onnx runtime aborted" },
    { message: "Speech recognition error: service-not-allowed" },
  ];

  for (const failure of failures) {
    for (const engine of ["whisper", "web-speech"]) {
      const message = describeSttFailure(failure, engine);
      assert.doesNotMatch(message, /MODEL_|TRANSCRIPTION_|STT_|onnx|Error:|undefined|null|Float32Array/i);
    }
  }
});
