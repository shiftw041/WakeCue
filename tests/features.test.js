import test from "node:test";
import assert from "node:assert/strict";
import { createInputEvent } from "../src/core/events.js";
import { FeatureWindow } from "../src/core/features.js";

test("feature window reports insufficient data instead of fatigue", () => {
  const window = new FeatureWindow({ windowMs: 1_000, minimumEvents: 4 });
  window.add(createInputEvent("key-press", 100));
  const snapshot = window.snapshot(500);
  assert.equal(snapshot.sufficientData, false);
  assert.equal(snapshot.eventCount, 1);
});

test("feature window aggregates keyboard and mouse without raw identities", () => {
  const window = new FeatureWindow({ windowMs: 1_000, minimumEvents: 4 });
  window.add(createInputEvent("key-press", 100));
  window.add(createInputEvent("key-hold", 140, { duration: 40 }));
  window.add(createInputEvent("key-press", 220));
  window.add(createInputEvent("mouse-move", 260, { dx: 3, dy: 4, distance: 5 }));
  window.add(createInputEvent("mouse-click", 300));
  const snapshot = window.snapshot(500);
  assert.equal(snapshot.sufficientData, true);
  assert.equal(snapshot.medianKeyInterval, 120);
  assert.equal(snapshot.medianKeyHold, 40);
  assert.equal(snapshot.mouseDistance, 5);
  assert.equal("key" in snapshot, false);
});

test("feature window prunes expired events", () => {
  const window = new FeatureWindow({ windowMs: 100, minimumEvents: 1 });
  window.add(createInputEvent("key-press", 10));
  assert.equal(window.snapshot(200).eventCount, 0);
  assert.equal(window.snapshot(200).idleMs, 190);
});

test("feature window consumes privacy-safe Windows aggregate buckets", () => {
  const window = new FeatureWindow({ windowMs: 60_000, minimumEvents: 4 });
  window.add(createInputEvent("input-bucket", 10_000, {
    keyCount: 8,
    mouseCount: 12,
    mouseDistance: 340,
    clickCount: 2,
    scrollCount: 1,
    idleMs: 250
  }));
  const snapshot = window.snapshot(10_000);
  assert.equal(snapshot.eventCount, 23);
  assert.equal(snapshot.keyRate, 8);
  assert.equal(snapshot.mouseRate, 12);
  assert.equal(snapshot.mouseDistance, 340);
  assert.equal(snapshot.clickRate, 2);
  assert.equal(snapshot.scrollRate, 1);
  assert.equal(snapshot.idleMs, 250);
  assert.equal(snapshot.sufficientData, true);
});
