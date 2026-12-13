export const PolicyState = Object.freeze({
  PAUSED: "paused",
  MONITORING: "monitoring",
  NUDGE: "nudge",
  ESCALATED: "escalated",
  COOLDOWN: "cooldown",
  RESTING: "resting",
  DND: "dnd"
});

const NO_RESPONSE_ACTIONS = new Set(["escalate", "rest", "dnd"]);

export class InterventionPolicy {
  constructor({
    riskThreshold = 0.72,
    confidenceThreshold = 0.6,
    consecutiveWindows = 3,
    nudgeTimeoutMs = 5_000,
    cooldownMs = 10 * 60_000,
    maximumAlertsPerHour = 3,
    noResponseAction = "escalate"
  } = {}) {
    this.config = {
      riskThreshold,
      confidenceThreshold,
      consecutiveWindows,
      nudgeTimeoutMs: Number.isFinite(nudgeTimeoutMs) && nudgeTimeoutMs > 0 ? nudgeTimeoutMs : 5_000,
      cooldownMs,
      maximumAlertsPerHour,
      noResponseAction: NO_RESPONSE_ACTIONS.has(noResponseAction) ? noResponseAction : "escalate"
    };
    this.state = PolicyState.MONITORING;
    this.stateSince = 0;
    this.until = 0;
    this.elevatedWindows = 0;
    this.alertHistory = [];
    this.triggerReason = null;
  }

  configure({ nudgeTimeoutMs, noResponseAction } = {}) {
    if (Number.isFinite(nudgeTimeoutMs) && nudgeTimeoutMs > 0) {
      this.config.nudgeTimeoutMs = nudgeTimeoutMs;
    }
    if (NO_RESPONSE_ACTIONS.has(noResponseAction)) {
      this.config.noResponseAction = noResponseAction;
    }
  }

  snapshot(now = Date.now()) {
    return Object.freeze({
      state: this.state,
      stateSince: this.stateSince,
      until: this.until,
      remainingMs: Math.max(0, this.until - now),
      triggerReason: this.triggerReason
    });
  }

  transition(state, now, { until = 0, reason = this.triggerReason } = {}) {
    this.state = state;
    this.stateSince = now;
    this.until = until;
    this.triggerReason = reason;
    if (state === PolicyState.MONITORING) this.elevatedWindows = 0;
    return this.snapshot(now);
  }

  observe(estimate, now = Date.now()) {
    this.tick(now);
    if (this.state !== PolicyState.MONITORING) return this.snapshot(now);
    if (estimate.status === "insufficient-data") {
      this.elevatedWindows = 0;
      return this.snapshot(now);
    }

    const elevated = estimate.risk >= this.config.riskThreshold && estimate.confidence >= this.config.confidenceThreshold;
    this.elevatedWindows = elevated ? this.elevatedWindows + 1 : 0;
    if (this.elevatedWindows >= this.config.consecutiveWindows && this.canAlert(now)) {
      return this.trigger("behavior-risk", now);
    }
    return this.snapshot(now);
  }

  canAlert(now) {
    this.alertHistory = this.alertHistory.filter((timestamp) => now - timestamp < 60 * 60_000);
    return this.alertHistory.length < this.config.maximumAlertsPerHour;
  }

  trigger(reason = "manual", now = Date.now(), { force = false } = {}) {
    this.tick(now);
    if (!force && this.state !== PolicyState.MONITORING) return this.snapshot(now);
    if (!force && !this.canAlert(now)) return this.snapshot(now);
    if (reason !== "manual") this.alertHistory.push(now);
    this.elevatedWindows = 0;
    return this.transition(PolicyState.NUDGE, now, { until: now + this.config.nudgeTimeoutMs, reason });
  }

  tick(now = Date.now()) {
    if (this.state === PolicyState.NUDGE && now >= this.until) {
      if (this.config.noResponseAction === "rest") {
        return this.transition(PolicyState.RESTING, now, { until: now + 5 * 60_000 });
      }
      if (this.config.noResponseAction === "dnd") {
        return this.transition(PolicyState.DND, now, { until: now + 30 * 60_000 });
      }
      return this.transition(PolicyState.ESCALATED, now);
    }
    if ([PolicyState.COOLDOWN, PolicyState.RESTING, PolicyState.DND].includes(this.state) && now >= this.until) {
      return this.transition(PolicyState.MONITORING, now, { reason: null });
    }
    return this.snapshot(now);
  }

  respond(action, now = Date.now()) {
    switch (action) {
      case "continue":
        return this.transition(PolicyState.COOLDOWN, now, { until: now + this.config.cooldownMs });
      case "wake":
        return this.transition(PolicyState.ESCALATED, now);
      case "rest":
        return this.transition(PolicyState.RESTING, now, { until: now + 5 * 60_000 });
      case "dnd":
        return this.transition(PolicyState.DND, now, { until: now + 30 * 60_000 });
      case "resume":
        return this.transition(PolicyState.MONITORING, now, { reason: null });
      case "pause":
        return this.transition(PolicyState.PAUSED, now, { reason: null });
      default:
        throw new TypeError(`Unsupported policy action: ${action}`);
    }
  }
}
