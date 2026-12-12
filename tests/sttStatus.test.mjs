import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const {
  DEFAULT_LLM_MODEL_ID,
  describeLlmModelLabel,
  describeNetwork,
  describeOfflineReadiness,
  describeSpeechEngine,
  describeSpeechEngineRow,
  describeSttModelLabel,
} = load("utils/sttStatus.js");
const { STT_MODEL_ID } = load("utils/sttModel.js");

test("a ready worker reports local Whisper with the configured model", () => {
  const status = describeSpeechEngine({ sttStatus: "ready" });
  assert.equal(status.engine, "whisper");
  assert.equal(status.engineLabel, "Local Whisper");
  assert.equal(status.state, "ready");
  assert.equal(status.ready, true);
  assert.equal(status.modelId, STT_MODEL_ID);
});

test("loading, error and idle are distinguished", () => {
  assert.equal(describeSpeechEngine({ sttStatus: "loading" }).stateLabel, "Loading");
  assert.equal(describeSpeechEngine({ sttStatus: "initializing" }).stateLabel, "Loading");
  assert.equal(describeSpeechEngine({ sttStatus: "idle" }).state, "idle");

  const error = describeSpeechEngine({ sttStatus: "error" });
  assert.equal(error.state, "error");
  assert.equal(error.engineLabel, "Unavailable");
  assert.equal(error.ready, false);
});

test("the fallback state names the browser engine, and is only ready when enabled", () => {
  const enabled = describeSpeechEngine({
    sttStatus: "fallback",
    webSpeechEnabled: true,
    webSpeechSupported: true,
    online: true,
  });
  assert.equal(enabled.engine, "browser-speech");
  assert.equal(enabled.engineLabel, "Browser Speech Recognition");
  assert.equal(enabled.ready, true);

  const disabled = describeSpeechEngine({
    sttStatus: "fallback",
    webSpeechEnabled: false,
    webSpeechSupported: true,
  });
  assert.equal(disabled.ready, false);
  assert.equal(disabled.engineLabel, "Browser Speech Recognition");
  assert.equal(disabled.stateLabel, "Unavailable");
});

test("a fallback never counts as ready while offline", () => {
  const status = describeSpeechEngine({
    sttStatus: "fallback",
    webSpeechEnabled: true,
    webSpeechSupported: true,
    online: false,
  });
  assert.equal(status.ready, false);
});

test("Offline Ready is claimed only when both local models are loaded", () => {
  const ready = describeOfflineReadiness({ sttStatus: "ready", llmStatus: "ready" });
  assert.equal(ready.ready, true);
  assert.equal(ready.label, "Offline Ready");

  const sttOnly = describeOfflineReadiness({ sttStatus: "ready", llmStatus: "idle" });
  assert.equal(sttOnly.ready, false);
  assert.notEqual(sttOnly.label, "Offline Ready");
  assert.match(sttOnly.detail, /language model/);

  const llmOnly = describeOfflineReadiness({ sttStatus: "loading", llmStatus: "ready" });
  assert.equal(llmOnly.ready, false);
  assert.match(llmOnly.detail, /speech model/);

  const fallback = describeOfflineReadiness({ sttStatus: "fallback", llmStatus: "ready" });
  assert.equal(fallback.ready, false, "Web Speech fallback is never offline-ready");
});

test("network status is labelled separately from model readiness", () => {
  assert.equal(describeNetwork(true).label, "Network: online");
  assert.equal(describeNetwork(false).label, "Network: offline");
  assert.doesNotMatch(describeNetwork(false).label, /Offline Ready/);
});

test("model labels are derived from the configured or loaded model", () => {
  const stt = describeSttModelLabel();
  assert.equal(stt.fullId, STT_MODEL_ID);
  assert.equal(stt.shortName, STT_MODEL_ID.split("/").pop());
  assert.match(stt.detail, /English only/);

  const llmDefault = describeLlmModelLabel(null);
  assert.equal(llmDefault.fullId, DEFAULT_LLM_MODEL_ID);

  const llmCustom = describeLlmModelLabel("Xenova/flan-t5-base");
  assert.equal(llmCustom.shortName, "flan-t5-base");
  assert.match(llmCustom.detail, /flan-t5-base/);
});

test("the status row derives its dot tone and text from one engine status", () => {
  const ready = describeSpeechEngineRow(describeSpeechEngine({ sttStatus: "ready" }));
  assert.equal(ready.tone, "ready");
  assert.equal(ready.label, "Local Whisper — Ready");
  assert.equal(ready.model, STT_MODEL_ID, "model identity travels separately");

  const loading = describeSpeechEngineRow(describeSpeechEngine({ sttStatus: "loading" }));
  assert.equal(loading.tone, "busy");
  assert.equal(loading.label, "Local Whisper — Loading");

  const downloading = describeSpeechEngineRow(
    describeSpeechEngine({ sttStatus: "downloading" }),
    { progress: 0.42 },
  );
  assert.equal(downloading.tone, "busy");
  assert.equal(downloading.label, "Local Whisper — Loading (42%)");
  assert.equal(downloading.model, STT_MODEL_ID);

  const idle = describeSpeechEngineRow(describeSpeechEngine({ sttStatus: "idle" }));
  assert.equal(idle.tone, "idle");
  assert.equal(idle.label, "Local Whisper — Not started");

  const error = describeSpeechEngineRow(describeSpeechEngine({ sttStatus: "error" }));
  assert.equal(error.tone, "error");
  assert.equal(error.label, "Unavailable — Error");
});

test("the fallback row names the browser engine and claims no local model", () => {
  const fallback = describeSpeechEngineRow(
    describeSpeechEngine({
      sttStatus: "fallback",
      webSpeechEnabled: true,
      webSpeechSupported: true,
      online: true,
    }),
  );
  assert.equal(fallback.tone, "busy");
  assert.match(fallback.label, /Browser Speech Recognition/);
  assert.equal(fallback.model, "", "the local model is not what is running");
});

test("the status row never claims readiness from the model id alone", () => {
  const notStarted = describeSpeechEngineRow(describeSpeechEngine({ sttStatus: "idle" }));
  assert.equal(notStarted.model, STT_MODEL_ID);
  assert.notEqual(notStarted.tone, "ready");
  assert.doesNotMatch(notStarted.label, /loaded|Ready/);
  assert.equal(notStarted.detail, describeSpeechEngine({ sttStatus: "idle" }).detail);
});
