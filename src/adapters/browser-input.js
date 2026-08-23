import { createInputEvent } from "../core/events.js";

export class BrowserInputAdapter {
  constructor(target = window) {
    this.target = target;
    this.subscribers = new Set();
    this.keyDownAt = new Map();
    this.lastPointer = null;
    this.abortController = null;
  }

  subscribe(subscriber) {
    this.subscribers.add(subscriber);
    return () => this.subscribers.delete(subscriber);
  }

  emit(event) {
    for (const subscriber of this.subscribers) subscriber(event);
  }

  isForeground() {
    const document = this.target.document;
    if (!document) return true;
    return document.visibilityState !== "hidden" && document.hasFocus();
  }

  start() {
    if (this.abortController) return;
    this.abortController = new AbortController();
    const options = { signal: this.abortController.signal, passive: true };

    this.target.addEventListener("keydown", (event) => {
      const now = performance.now();
      if (!event.repeat) {
        this.keyDownAt.set(event.code, now);
        this.emit(createInputEvent("key-press", now));
      }
    }, options);

    this.target.addEventListener("keyup", (event) => {
      const now = performance.now();
      const startedAt = this.keyDownAt.get(event.code);
      this.keyDownAt.delete(event.code);
      if (Number.isFinite(startedAt)) this.emit(createInputEvent("key-hold", now, { duration: now - startedAt }));
    }, options);

    this.target.addEventListener("pointermove", (event) => {
      const now = performance.now();
      if (this.lastPointer) {
        const dx = event.clientX - this.lastPointer.x;
        const dy = event.clientY - this.lastPointer.y;
        const distance = Math.hypot(dx, dy);
        if (distance > 0) this.emit(createInputEvent("mouse-move", now, { dx, dy, distance }));
      }
      this.lastPointer = { x: event.clientX, y: event.clientY };
    }, options);

    this.target.addEventListener("pointerdown", () => {
      this.emit(createInputEvent("mouse-click", performance.now()));
    }, options);

    this.target.addEventListener("wheel", (event) => {
      this.emit(createInputEvent("scroll", performance.now(), { delta: Math.abs(event.deltaY) }));
    }, options);
  }

  stop() {
    this.abortController?.abort();
    this.abortController = null;
    this.keyDownAt.clear();
    this.lastPointer = null;
  }
}
