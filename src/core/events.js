const ALLOWED_TYPES = new Set([
  "key-press",
  "key-hold",
  "mouse-move",
  "mouse-click",
  "scroll",
  "input-bucket"
]);

const ALLOWED_FIELDS = new Set([
  "type", "timestamp", "duration", "dx", "dy", "distance", "delta",
  "keyCount", "mouseCount", "mouseDistance", "clickCount", "scrollCount", "idleMs"
]);

export function createInputEvent(type, timestamp, metrics = {}) {
  if (!ALLOWED_TYPES.has(type)) throw new TypeError(`Unsupported input event: ${type}`);
  if (!Number.isFinite(timestamp)) throw new TypeError("Input event timestamp must be finite");

  for (const [field, value] of Object.entries(metrics)) {
    if (!ALLOWED_FIELDS.has(field)) throw new TypeError(`Input event field is not privacy-safe: ${field}`);
    if (!Number.isFinite(value)) throw new TypeError(`Input event metric must be finite: ${field}`);
  }

  return Object.freeze({ type, timestamp, ...metrics });
}

export function isPrivacySafeEvent(event) {
  if (!event || !ALLOWED_TYPES.has(event.type)) return false;
  return Object.keys(event).every((field) => ALLOWED_FIELDS.has(field));
}

export const inputEventTypes = Object.freeze([...ALLOWED_TYPES]);
