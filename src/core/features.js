const DEFAULT_WINDOW_MS = 60_000;

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const midpoint = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[midpoint] : (sorted[midpoint - 1] + sorted[midpoint]) / 2;
}

function percentile(values, ratio) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))];
}

export class FeatureWindow {
  constructor({ windowMs = DEFAULT_WINDOW_MS, minimumEvents = 12 } = {}) {
    this.windowMs = windowMs;
    this.minimumEvents = minimumEvents;
    this.events = [];
    this.lastEventAt = null;
  }

  add(event) {
    this.events.push(event);
    this.lastEventAt = event.timestamp;
    this.prune(event.timestamp);
  }

  prune(now) {
    const boundary = now - this.windowMs;
    while (this.events.length && this.events[0].timestamp < boundary) this.events.shift();
  }

  snapshot(now = performance.now()) {
    this.prune(now);
    const keyEvents = this.events.filter((event) => event.type === "key-press");
    const holds = this.events.filter((event) => event.type === "key-hold").map((event) => event.duration);
    const mouseMoves = this.events.filter((event) => event.type === "mouse-move");
    const clicks = this.events.filter((event) => event.type === "mouse-click");
    const scrolls = this.events.filter((event) => event.type === "scroll");
    const keyIntervals = keyEvents.slice(1).map((event, index) => event.timestamp - keyEvents[index].timestamp);
    const mouseDistance = mouseMoves.reduce((total, event) => total + event.distance, 0);

    const bins = new Set(this.events.map((event) => Math.floor((now - event.timestamp) / 5_000)));
    const possibleBins = Math.max(1, Math.ceil(this.windowMs / 5_000));
    const activeRatio = Math.min(1, bins.size / possibleBins);
    const coverage = Math.min(1, this.events.length / Math.max(this.minimumEvents * 4, 1));

    return Object.freeze({
      schemaVersion: 1,
      capturedAt: now,
      idleMs: this.lastEventAt === null ? null : Math.max(0, now - this.lastEventAt),
      eventCount: this.events.length,
      sufficientData: this.events.length >= this.minimumEvents,
      coverage,
      keyRate: keyEvents.length * (60_000 / this.windowMs),
      medianKeyInterval: median(keyIntervals),
      p90KeyInterval: percentile(keyIntervals, 0.9),
      medianKeyHold: median(holds),
      mouseRate: mouseMoves.length * (60_000 / this.windowMs),
      mouseDistance,
      clickRate: clicks.length * (60_000 / this.windowMs),
      scrollRate: scrolls.length * (60_000 / this.windowMs),
      activeRatio
    });
  }
}

export const featureMath = Object.freeze({ median, percentile });
