const METRICS = ["keyRate", "medianKeyInterval", "medianKeyHold", "mouseRate", "mouseDistance", "activeRatio", "idleMs"];
const BASELINE_LIMIT = 120;
const SPREAD_FLOORS = Object.freeze({
  keyRate: 1,
  medianKeyInterval: 5,
  medianKeyHold: 5,
  mouseRate: 1,
  mouseDistance: 10,
  activeRatio: 0.05,
  idleMs: 250
});

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function mad(values, center) {
  return median(values.map((value) => Math.abs(value - center)));
}

function clamp(value, minimum = 0, maximum = 1) {
  return Math.min(maximum, Math.max(minimum, value));
}

function normalizeBaselineWindow(features) {
  if (!features || typeof features !== "object") return null;
  const window = Object.fromEntries(METRICS.map((metric) => [
    metric,
    Number.isFinite(features[metric]) ? Math.max(0, features[metric]) : 0
  ]));
  window.coverage = Number.isFinite(features.coverage) ? clamp(features.coverage) : 0;
  return Object.freeze(window);
}

export class AlertnessEstimator {
  constructor({ minimumBaselineWindows = 6, baseline = null, idleEvidenceMs = 20_000 } = {}) {
    this.minimumBaselineWindows = minimumBaselineWindows;
    this.idleEvidenceMs = idleEvidenceMs;
    this.baselineWindows = [];
    this.restoreBaseline(baseline);
  }

  addBaseline(features) {
    if (!features.sufficientData) return false;
    const window = normalizeBaselineWindow(features);
    if (!window) return false;
    this.baselineWindows.push(window);
    if (this.baselineWindows.length > BASELINE_LIMIT) this.baselineWindows.shift();
    return true;
  }

  restoreBaseline(baseline) {
    const windows = baseline?.schemaVersion === 1 && Array.isArray(baseline.windows)
      ? baseline.windows
      : [];
    this.baselineWindows = windows
      .map(normalizeBaselineWindow)
      .filter(Boolean)
      .slice(-BASELINE_LIMIT);
  }

  exportBaseline() {
    return {
      schemaVersion: 1,
      windows: this.baselineWindows.map((window) => ({ ...window }))
    };
  }

  get calibrationProgress() {
    return clamp(this.baselineWindows.length / this.minimumBaselineWindows);
  }

  estimate(features) {
    const idleEvidence = this.baselineWindows.length >= this.minimumBaselineWindows
      && Number.isFinite(features.idleMs)
      && features.idleMs >= this.idleEvidenceMs;

    if (!features.sufficientData && !idleEvidence) {
      return Object.freeze({ status: "insufficient-data", risk: 0, confidence: features.coverage, reasons: [] });
    }

    if (this.baselineWindows.length < this.minimumBaselineWindows) {
      return Object.freeze({
        status: "calibrating",
        risk: 0,
        confidence: this.calibrationProgress * 0.5,
        reasons: ["正在建立个人清醒基线"]
      });
    }

    const baselines = Object.fromEntries(METRICS.map((metric) => {
      const values = this.baselineWindows.map((window) => window[metric]);
      const center = median(values);
      return [metric, { center, spread: Math.max(SPREAD_FLOORS[metric], 1.4826 * mad(values, center)) }];
    }));

    const z = Object.fromEntries(METRICS.map((metric) => {
      const value = Number.isFinite(features[metric]) ? features[metric] : 0;
      return [metric, (value - baselines[metric].center) / (baselines[metric].spread + 1e-6)];
    }));

    const components = [
      { value: clamp(-z.keyRate / 3), weight: 0.26, reason: "键盘活动低于个人基线" },
      { value: clamp(z.medianKeyInterval / 3), weight: 0.05, reason: "按键间隔高于个人基线" },
      { value: clamp(z.medianKeyHold / 3), weight: 0.03, reason: "按键保持时间变长" },
      { value: clamp(-z.mouseRate / 3), weight: 0.26, reason: "鼠标活动低于个人基线" },
      { value: clamp(-z.activeRatio), weight: 0.22, reason: "活动节奏变得零散" },
      { value: clamp(z.idleMs / 3), weight: 0.18, reason: "当前页面持续没有输入" }
    ];
    const weightedRisk = clamp(components.reduce((total, item) => total + item.value * item.weight, 0));
    const idleRiskFloor = idleEvidence
      ? clamp(0.5 + ((features.idleMs - this.idleEvidenceMs) / 20_000) * 0.45)
      : 0;
    const risk = Math.max(weightedRisk, idleRiskFloor);
    const reasons = components.filter((item) => item.value >= 0.35).sort((a, b) => b.value - a.value).slice(0, 2).map((item) => item.reason);
    const confidence = clamp(0.55 + features.coverage * 0.35 + Math.min(this.baselineWindows.length, 30) / 300);

    return Object.freeze({
      status: risk >= 0.72 ? "elevated" : "stable",
      risk,
      confidence: idleEvidence ? Math.max(0.68, confidence) : confidence,
      reasons
    });
  }
}
