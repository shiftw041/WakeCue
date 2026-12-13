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
    const aggregateActivity = event.type === "input-bucket"
      ? event.keyCount + event.mouseCount + event.clickCount + event.scrollCount
      : 1;
    if (aggregateActivity > 0) {
      this.lastEventAt = event.type === "input-bucket"
        ? event.timestamp - Math.max(0, event.idleMs || 0)
        : event.timestamp;
    } else if (event.type === "input-bucket" && Number.isFinite(event.idleMs)) {
      this.lastEventAt = event.timestamp - Math.max(0, event.idleMs);
    }
    this.prune(event.timestamp);
  }

  prune(now) {
    const boundary = now - this.windowMs;
    while (this.events.length && this.events[0].timestamp < boundary) this.events.shift();
  }

  snapshot(now = performance.now()) {
    this.prune(now);
    const aggregateEvents = this.events.filter((event) => event.type === "input-bucket");
    const keyEvents = this.events.filter((event) => event.type === "key-press");
    const holds = this.events.filter((event) => event.type === "key-hold").map((event) => event.duration);
    const mouseMoves = this.events.filter((event) => event.type === "mouse-move");
    const clicks = this.events.filter((event) => event.type === "mouse-click");
    const scrolls = this.events.filter((event) => event.type === "scroll");
    const keyIntervals = keyEvents.slice(1).map((event, index) => event.timestamp - keyEvents[index].timestamp);
    const aggregateKeyCount = aggregateEvents.reduce((total, event) => total + event.keyCount, 0);
    const aggregateMouseCount = aggregateEvents.reduce((total, event) => total + event.mouseCount, 0);
    const aggregateClickCount = aggregateEvents.reduce((total, event) => total + event.clickCount, 0);
    const aggregateScrollCount = aggregateEvents.reduce((total, event) => total + event.scrollCount, 0);
    const aggregateEventCount = aggregateKeyCount + aggregateMouseCount + aggregateClickCount + aggregateScrollCount;
    const eventCount = this.events.length - aggregateEvents.length + aggregateEventCount;
    const mouseDistance = mouseMoves.reduce((total, event) => total + event.distance, 0)
      + aggregateEvents.reduce((total, event) => total + event.mouseDistance, 0);

    const activeEvents = this.events.filter((event) => event.type !== "input-bucket"
      || event.keyCount + event.mouseCount + event.clickCount + event.scrollCount > 0);
    const bins = new Set(activeEvents.map((event) => Math.floor((now - event.timestamp) / 5_000)));
    const possibleBins = Math.max(1, Math.ceil(this.windowMs / 5_000));
    const activeRatio = Math.min(1, bins.size / possibleBins);
    const coverage = Math.min(1, eventCount / Math.max(this.minimumEvents * 4, 1));

    return Object.freeze({
      schemaVersion: 1,
      capturedAt: now,
      idleMs: this.lastEventAt === null ? null : Math.max(0, now - this.lastEventAt),
      eventCount,
      sufficientData: eventCount >= this.minimumEvents,
      coverage,
      keyRate: (keyEvents.length + aggregateKeyCount) * (60_000 / this.windowMs),
      medianKeyInterval: median(keyIntervals),
      p90KeyInterval: percentile(keyIntervals, 0.9),
      medianKeyHold: median(holds),
      mouseRate: (mouseMoves.length + aggregateMouseCount) * (60_000 / this.windowMs),
      mouseDistance,
      clickRate: (clicks.length + aggregateClickCount) * (60_000 / this.windowMs),
      scrollRate: (scrolls.length + aggregateScrollCount) * (60_000 / this.windowMs),
      activeRatio
    });
  }
}

export const featureMath = Object.freeze({ median, percentile });
