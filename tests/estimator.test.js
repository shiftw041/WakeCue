import test from "node:test";
import assert from "node:assert/strict";
import { AlertnessEstimator } from "../src/core/estimator.js";
import { InterventionPolicy, PolicyState } from "../src/core/policy.js";

function sample(overrides = {}) {
  return {
    sufficientData: true,
    coverage: 1,
    keyRate: 120,
    medianKeyInterval: 140,
    medianKeyHold: 75,
    mouseRate: 220,
    mouseDistance: 2_000,
    activeRatio: 0.9,
    idleMs: 250,
    ...overrides
  };
}

test("estimator remains in calibration until enough windows exist", () => {
  const estimator = new AlertnessEstimator({ minimumBaselineWindows: 3 });
  estimator.addBaseline(sample());
  assert.equal(estimator.estimate(sample()).status, "calibrating");
});

test("estimator returns stable for baseline-like behavior", () => {
  const estimator = new AlertnessEstimator({ minimumBaselineWindows: 3 });
  estimator.addBaseline(sample({ keyRate: 116 }));
  estimator.addBaseline(sample({ keyRate: 120 }));
  estimator.addBaseline(sample({ keyRate: 124 }));
  const result = estimator.estimate(sample({ keyRate: 121 }));
  assert.equal(result.status, "stable");
  assert.ok(result.confidence >= 0.6);
});

test("estimator can detect multi-signal deterioration", () => {
  const estimator = new AlertnessEstimator({ minimumBaselineWindows: 4 });
  [0, 1, 2, 3].forEach((offset) => estimator.addBaseline(sample({ keyRate: 118 + offset * 2, mouseRate: 215 + offset * 4, medianKeyInterval: 138 + offset })));
  const result = estimator.estimate(sample({ keyRate: 20, mouseRate: 25, medianKeyInterval: 680, medianKeyHold: 240, activeRatio: 0.18 }));
  assert.equal(result.status, "elevated");
  assert.ok(result.risk >= 0.72);
});

test("estimator treats sparse input as unknown", () => {
  const estimator = new AlertnessEstimator();
  const result = estimator.estimate({ sufficientData: false, coverage: 0.1 });
  assert.equal(result.status, "insufficient-data");
  assert.equal(result.risk, 0);
});

test("estimator restores aggregate baseline without recalibrating", () => {
  const source = new AlertnessEstimator({ minimumBaselineWindows: 3 });
  source.addBaseline(sample({ keyRate: 116 }));
  source.addBaseline(sample({ keyRate: 120 }));
  source.addBaseline(sample({ keyRate: 124 }));

  const restored = new AlertnessEstimator({ minimumBaselineWindows: 3, baseline: source.exportBaseline() });
  assert.equal(restored.calibrationProgress, 1);
  assert.equal(restored.estimate(sample()).status, "stable");
});

test("calibrated inactivity can become elevated without enough recent events", () => {
  const estimator = new AlertnessEstimator({ minimumBaselineWindows: 3, idleEvidenceMs: 20_000 });
  estimator.addBaseline(sample({ keyRate: 116, mouseRate: 210 }));
  estimator.addBaseline(sample({ keyRate: 120, mouseRate: 220 }));
  estimator.addBaseline(sample({ keyRate: 124, mouseRate: 230 }));

  const result = estimator.estimate(sample({
    sufficientData: false,
    coverage: 0.05,
    keyRate: 0,
    medianKeyInterval: 0,
    medianKeyHold: 0,
    mouseRate: 0,
    mouseDistance: 0,
    activeRatio: 0,
    idleMs: 30_000
  }));

  assert.equal(result.status, "elevated");
  assert.ok(result.risk >= 0.72);
  assert.ok(result.confidence >= 0.6);
});

test("calibrated foreground inactivity reaches the natural nudge policy", () => {
  const estimator = new AlertnessEstimator({ minimumBaselineWindows: 3, idleEvidenceMs: 20_000 });
  const policy = new InterventionPolicy({ consecutiveWindows: 3 });
  estimator.addBaseline(sample({ keyRate: 116 }));
  estimator.addBaseline(sample({ keyRate: 120 }));
  estimator.addBaseline(sample({ keyRate: 124 }));

  [30_000, 35_000, 40_000].forEach((idleMs, index) => {
    policy.observe(estimator.estimate(sample({ idleMs })), 1_000 + index * 5_000);
  });

  assert.equal(policy.state, PolicyState.NUDGE);
});
