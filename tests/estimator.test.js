import test from "node:test";
import assert from "node:assert/strict";
import { AlertnessEstimator } from "../src/core/estimator.js";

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
