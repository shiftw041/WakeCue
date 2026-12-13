import test from "node:test";
import assert from "node:assert/strict";
import { createInputEvent, isPrivacySafeEvent } from "../src/core/events.js";

test("input events accept only aggregate-safe fields", () => {
  const event = createInputEvent("mouse-move", 100, { dx: 4, dy: -3, distance: 5 });
  assert.equal(isPrivacySafeEvent(event), true);
  assert.deepEqual(event, { type: "mouse-move", timestamp: 100, dx: 4, dy: -3, distance: 5 });
});

test("input events reject character or key identity fields", () => {
  assert.throws(() => createInputEvent("key-press", 100, { key: "A" }), /privacy-safe/);
  assert.throws(() => createInputEvent("key-press", 100, { code: 65 }), /privacy-safe/);
});

test("input events reject unsupported event types", () => {
  assert.throws(() => createInputEvent("clipboard", 100), /Unsupported/);
});

test("desktop aggregate events cannot contain key identities", () => {
  const event = createInputEvent("input-bucket", 100, {
    keyCount: 3,
    mouseCount: 4,
    mouseDistance: 30,
    clickCount: 1,
    scrollCount: 0,
    idleMs: 20
  });
  assert.equal(isPrivacySafeEvent(event), true);
  assert.throws(() => createInputEvent("input-bucket", 100, { virtualKey: 65 }), /privacy-safe/);
});
