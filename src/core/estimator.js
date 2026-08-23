const METRICS = ["keyRate", "medianKeyInterval", "medianKeyHold", "mouseRate", "mouseDistance", "activeRatio"];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function mad(values, center) {
  return median(values.map((value) => Math.abs(value - center))) || 1;
}

function clamp(value, minimum = 0, maximum = 1) {
  return Math.min(maximum, Math.max(minimum, value));
}

export class AlertnessEstimator {
  constructor({ minimumBaselineWindows = 6 } = {}) {
    this.minimumBaselineWindows = minimumBaselineWindows;
    this.baselineWindows = [];
  }

  addBaseline(features) {
    if (!features.sufficientData) return false;
    this.baselineWindows.push(features);
    if (this.baselineWindows.length > 120) this.baselineWindows.shift();
    return true;
  }

  get calibrationProgress() {
    return clamp(this.baselineWindows.length / this.minimumBaselineWindows);
  }

  estimate(features) {
    if (!features.sufficientData) {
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
      return [metric, { center, spread: 1.4826 * mad(values, center) }];
    }));

    const z = Object.fromEntries(METRICS.map((metric) => [
      metric,
      (features[metric] - baselines[metric].center) / (baselines[metric].spread + 1e-6)
    ]));

    const components = [
      { value: clamp(-z.keyRate / 3), reason: "键盘活动低于个人基线" },
      { value: clamp(z.medianKeyInterval / 3), reason: "按键间隔高于个人基线" },
      { value: clamp(z.medianKeyHold / 3), reason: "按键保持时间变长" },
      { value: clamp(-z.mouseRate / 3), reason: "鼠标活动低于个人基线" },
      { value: clamp(-z.activeRatio / 3), reason: "活动节奏变得零散" }
    ];
    const risk = clamp(components.reduce((total, item) => total + item.value, 0) / components.length);
    const reasons = components.filter((item) => item.value >= 0.35).sort((a, b) => b.value - a.value).slice(0, 2).map((item) => item.reason);

    return Object.freeze({
      status: risk >= 0.72 ? "elevated" : "stable",
      risk,
      confidence: clamp(0.55 + features.coverage * 0.35 + Math.min(this.baselineWindows.length, 30) / 300),
      reasons
    });
  }
}
