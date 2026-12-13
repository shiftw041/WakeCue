import { createInputEvent } from "../core/events.js";
import { desktopInvoke, isDesktopRuntime } from "./desktop-runtime.js";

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

export class DesktopInputAdapter {
  constructor({ intervalMs = 1_000 } = {}) {
    this.intervalMs = intervalMs;
    this.subscribers = new Set();
    this.timer = null;
    this.inFlight = false;
    this.isSystemWide = true;
    this.lastError = "";
  }

  subscribe(subscriber) {
    this.subscribers.add(subscriber);
    return () => this.subscribers.delete(subscriber);
  }

  emit(event) {
    for (const subscriber of this.subscribers) subscriber(event);
  }

  isForeground() {
    return true;
  }

  async poll() {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      const snapshot = await desktopInvoke("desktop_input_snapshot");
      this.lastError = snapshot.supported ? "" : snapshot.error || "Windows 后台输入采样未启动";
      this.emit(createInputEvent("input-bucket", performance.now(), {
        keyCount: snapshot.keyPresses,
        mouseCount: snapshot.mouseMoves,
        mouseDistance: snapshot.mouseDistance,
        clickCount: snapshot.mouseClicks,
        scrollCount: snapshot.scrollEvents,
        idleMs: snapshot.idleMs ?? 0
      }));
    } catch (error) {
      this.lastError = error?.message || "后台输入采样失败";
    } finally {
      this.inFlight = false;
    }
  }

  start() {
    if (this.timer) return;
    desktopInvoke("set_desktop_input_monitoring", { enabled: true }).catch((error) => {
      this.lastError = error?.message || "后台输入采样启动失败";
    });
    this.poll();
    this.timer = setInterval(() => this.poll(), this.intervalMs);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    desktopInvoke("set_desktop_input_monitoring", { enabled: false }).catch(() => {});
  }
}

export function createInputAdapter(target = window) {
  return isDesktopRuntime() ? new DesktopInputAdapter() : new BrowserInputAdapter(target);
}
