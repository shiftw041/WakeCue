import test from "node:test";
import assert from "node:assert/strict";
import { InterventionPolicy, PolicyState } from "../src/core/policy.js";

const elevated = { status: "elevated", risk: 0.8, confidence: 0.85 };

test("policy requires consecutive elevated windows", () => {
  const policy = new InterventionPolicy({ consecutiveWindows: 3 });
  policy.observe(elevated, 1_000);
  policy.observe(elevated, 2_000);
  assert.equal(policy.state, PolicyState.MONITORING);
  policy.observe(elevated, 3_000);
  assert.equal(policy.state, PolicyState.NUDGE);
});

test("nudge escalates after timeout", () => {
  const policy = new InterventionPolicy({ nudgeTimeoutMs: 5_000 });
  policy.trigger("manual", 1_000);
  policy.tick(5_999);
  assert.equal(policy.state, PolicyState.NUDGE);
  policy.tick(6_000);
  assert.equal(policy.state, PolicyState.ESCALATED);
});

test("nudge timeout supports a three-second response window", () => {
  const policy = new InterventionPolicy({ nudgeTimeoutMs: 3_000 });
  policy.trigger("manual", 1_000);
  policy.tick(3_999);
  assert.equal(policy.state, PolicyState.NUDGE);
  policy.tick(4_000);
  assert.equal(policy.state, PolicyState.ESCALATED);
});

test("no-response action can start rest or dnd", () => {
  const restPolicy = new InterventionPolicy({ nudgeTimeoutMs: 3_000, noResponseAction: "rest" });
  restPolicy.trigger("manual", 1_000);
  restPolicy.tick(4_000);
  assert.equal(restPolicy.state, PolicyState.RESTING);
  assert.equal(restPolicy.snapshot(4_000).remainingMs, 5 * 60_000);

  const dndPolicy = new InterventionPolicy({ nudgeTimeoutMs: 3_000, noResponseAction: "dnd" });
  dndPolicy.trigger("manual", 1_000);
  dndPolicy.tick(4_000);
  assert.equal(dndPolicy.state, PolicyState.DND);
  assert.equal(dndPolicy.snapshot(4_000).remainingMs, 30 * 60_000);
});

test("invalid reminder settings fall back to the safe escalation path", () => {
  const policy = new InterventionPolicy({ nudgeTimeoutMs: Number.NaN, noResponseAction: "unsupported" });
  policy.trigger("manual", 1_000);
  policy.tick(5_999);
  assert.equal(policy.state, PolicyState.NUDGE);
  policy.tick(6_000);
  assert.equal(policy.state, PolicyState.ESCALATED);
});

test("user choices enter cooldown, rest, or dnd", () => {
  const policy = new InterventionPolicy();
  policy.trigger("manual", 1_000);
  policy.respond("continue", 2_000);
  assert.equal(policy.state, PolicyState.COOLDOWN);
  policy.respond("rest", 3_000);
  assert.equal(policy.state, PolicyState.RESTING);
  policy.respond("dnd", 4_000);
  assert.equal(policy.state, PolicyState.DND);
  policy.respond("resume", 5_000);
  assert.equal(policy.state, PolicyState.MONITORING);
});

test("insufficient data resets elevated sequence", () => {
  const policy = new InterventionPolicy({ consecutiveWindows: 2 });
  policy.observe(elevated, 1_000);
  policy.observe({ status: "insufficient-data", risk: 0, confidence: 0.1 }, 2_000);
  policy.observe(elevated, 3_000);
  assert.equal(policy.state, PolicyState.MONITORING);
});

test("hourly alert budget blocks additional automatic alerts", () => {
  const policy = new InterventionPolicy({ consecutiveWindows: 1, maximumAlertsPerHour: 1, cooldownMs: 1 });
  policy.observe(elevated, 1_000);
  policy.respond("continue", 1_001);
  policy.tick(1_002);
  policy.observe(elevated, 2_000);
  assert.equal(policy.state, PolicyState.MONITORING);
});
