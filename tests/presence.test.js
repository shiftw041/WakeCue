import test from "node:test";
import assert from "node:assert/strict";
import { isPossiblyAway, normalizeAwayTimeoutMinutes } from "../src/core/presence.js";

test("possible-away starts at the configured idle threshold", () => {
  assert.equal(isPossiblyAway(299_999, 5), false);
  assert.equal(isPossiblyAway(300_000, 5), true);
});

test("possible-away requires a valid idle sample", () => {
  assert.equal(isPossiblyAway(null, 5), false);
  assert.equal(isPossiblyAway(undefined, 5), false);
});

test("invalid away timeouts fall back to five minutes", () => {
  assert.equal(normalizeAwayTimeoutMinutes(1), 5);
  assert.equal(isPossiblyAway(299_999, 1), false);
  assert.equal(isPossiblyAway(300_000, 1), true);
});
