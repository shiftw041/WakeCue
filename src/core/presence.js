export const DEFAULT_AWAY_TIMEOUT_MINUTES = 5;
export const AWAY_TIMEOUT_OPTIONS = Object.freeze([3, 5, 10, 15]);

export function normalizeAwayTimeoutMinutes(value) {
  const timeout = Number(value);
  return AWAY_TIMEOUT_OPTIONS.includes(timeout) ? timeout : DEFAULT_AWAY_TIMEOUT_MINUTES;
}

export function isPossiblyAway(idleMs, timeoutMinutes = DEFAULT_AWAY_TIMEOUT_MINUTES) {
  if (idleMs === null || idleMs === undefined || !Number.isFinite(Number(idleMs))) return false;
  return Number(idleMs) >= normalizeAwayTimeoutMinutes(timeoutMinutes) * 60_000;
}
