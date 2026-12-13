import test from "node:test";
import assert from "node:assert/strict";
import { chooseDefaultVoiceCue, DEFAULT_VOICE_CUES, validateCueMetadata } from "../src/core/audio.js";

test("default prompt voice groups avoid immediate repetition", () => {
  const first = chooseDefaultVoiceCue(() => 0, -1);
  const second = chooseDefaultVoiceCue(() => 0, first.index);
  assert.equal(DEFAULT_VOICE_CUES.length >= 8, true);
  assert.notEqual(second.index, first.index);
});

test("imported reminder audio is limited to ten seconds", () => {
  assert.equal(validateCueMetadata({ type: "audio/mpeg", size: 1024, duration: 10 }), true);
  assert.throws(() => validateCueMetadata({ type: "audio/mpeg", size: 1024, duration: 10.2 }), /10 秒/);
  assert.throws(() => validateCueMetadata({ type: "text/plain", size: 1024, duration: 1 }), /音频/);
});
