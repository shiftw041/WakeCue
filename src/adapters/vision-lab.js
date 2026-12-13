const SAMPLE_INTERVAL_MS = 333;
const DEFAULT_DURATION_MS = 30_000;
const BLINK_THRESHOLD = 0.55;

function withTimeout(promise, milliseconds, code) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error(code), { code })), milliseconds);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

function scoreFor(categories, name) {
  return categories.find((category) => category.categoryName === name)?.score || 0;
}

export class VisionLab {
  constructor({ video, onUpdate, onFinish }) {
    this.video = video;
    this.onUpdate = onUpdate;
    this.onFinish = onFinish;
    this.running = false;
    this.timer = null;
    this.stream = null;
    this.landmarker = null;
    this.startedAt = 0;
    this.inferenceTimes = [];
    this.faceSamples = 0;
    this.sampleCount = 0;
    this.blinkCount = 0;
    this.wasBlinking = false;
  }

  async start(durationMs = DEFAULT_DURATION_MS, { sampleIntervalMs = SAMPLE_INTERVAL_MS, mode = "test" } = {}) {
    if (this.running) return;
    this.running = true;
    this.mode = mode;
    this.sampleIntervalMs = Math.max(333, sampleIntervalMs);
    this.inferenceTimes = [];
    this.faceSamples = 0;
    this.sampleCount = 0;
    this.blinkCount = 0;
    this.wasBlinking = false;
    this.onUpdate({ phase: "loading" });

    try {
      const { FaceLandmarker, FilesetResolver } = await withTimeout(import("@mediapipe/tasks-vision"), 8_000, "runtime-timeout");
      this.onUpdate({ phase: "permission" });
      const cameraRequest = navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 320 },
          height: { ideal: 240 },
          frameRate: { ideal: 10, max: 15 },
          facingMode: "user"
        },
        audio: false
      });
      cameraRequest.then((lateStream) => {
        if (!this.running) lateStream.getTracks().forEach((track) => track.stop());
      }).catch(() => {});
      const stream = await withTimeout(cameraRequest, 15_000, "permission-timeout");
      if (!this.running) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      this.onUpdate({ phase: "preview" });
      this.onUpdate({ phase: "initializing" });

      const vision = await withTimeout(FilesetResolver.forVisionTasks("/vendor/mediapipe/wasm"), 20_000, "model-timeout");
      this.landmarker = await withTimeout(FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: new URL("../assets/models/face_landmarker.task", import.meta.url).href,
          delegate: "CPU"
        },
        runningMode: "VIDEO",
        numFaces: 1,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: false
      }), 30_000, "model-timeout");

      this.startedAt = performance.now();
      this.durationMs = durationMs;
      this.onUpdate({ phase: "running", remainingSeconds: Number.isFinite(durationMs) ? Math.ceil(durationMs / 1000) : null });
      this.scheduleNext(0);
    } catch (error) {
      const reason = error?.name === "NotAllowedError"
        ? "permission"
        : error?.name === "NotFoundError"
          ? "device-missing"
          : error?.name === "NotReadableError"
            ? "device-busy"
        : error?.code === "permission-timeout"
          ? "permission-timeout"
          : error?.code === "runtime-timeout"
            ? "runtime-timeout"
          : error?.code === "model-timeout"
            ? "model-timeout"
            : "unavailable";
      this.stop(reason);
    }
  }

  scheduleNext(delay = this.sampleIntervalMs || SAMPLE_INTERVAL_MS) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sample(), delay);
  }

  sample() {
    if (!this.running || !this.landmarker || this.video.readyState < 2) {
      if (this.running) this.scheduleNext();
      return;
    }

    const now = performance.now();
    if (Number.isFinite(this.durationMs) && now - this.startedAt >= this.durationMs) {
      this.stop("complete");
      return;
    }

    const before = performance.now();
    const result = this.landmarker.detectForVideo(this.video, now);
    const inferenceMs = performance.now() - before;
    const categories = result.faceBlendshapes?.[0]?.categories || [];
    const facePresent = categories.length > 0;
    const leftBlink = scoreFor(categories, "eyeBlinkLeft");
    const rightBlink = scoreFor(categories, "eyeBlinkRight");
    const blinking = facePresent && (leftBlink + rightBlink) / 2 >= BLINK_THRESHOLD;

    this.sampleCount += 1;
    if (facePresent) this.faceSamples += 1;
    if (blinking && !this.wasBlinking) this.blinkCount += 1;
    this.wasBlinking = blinking;
    this.inferenceTimes.push(inferenceMs);

    const averageInferenceMs = this.inferenceTimes.reduce((sum, value) => sum + value, 0) / this.inferenceTimes.length;
    this.onUpdate({
      phase: "running",
      facePresent,
      leftBlink,
      rightBlink,
      blinkCount: this.blinkCount,
      inferenceMs,
      averageInferenceMs,
      estimatedMainThreadShare: Math.min(100, averageInferenceMs / SAMPLE_INTERVAL_MS * 100),
      remainingSeconds: Number.isFinite(this.durationMs)
        ? Math.max(0, Math.ceil((this.durationMs - (now - this.startedAt)) / 1000))
        : null
    });
    this.scheduleNext(Math.max(0, this.sampleIntervalMs - inferenceMs));
  }

  stop(reason = "stopped") {
    clearTimeout(this.timer);
    this.timer = null;
    this.running = false;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video?.pause();
    if (this.video) this.video.srcObject = null;
    this.landmarker?.close();
    this.landmarker = null;

    const averageInferenceMs = this.inferenceTimes.length
      ? this.inferenceTimes.reduce((sum, value) => sum + value, 0) / this.inferenceTimes.length
      : 0;
    const summary = {
      reason,
      mode: this.mode,
      sampleCount: this.sampleCount,
      facePresenceRatio: this.sampleCount ? this.faceSamples / this.sampleCount : 0,
      blinkCount: this.blinkCount,
      averageInferenceMs,
      estimatedMainThreadShare: Math.min(100, averageInferenceMs / SAMPLE_INTERVAL_MS * 100)
    };
    this.onFinish(summary);
    this.inferenceTimes = [];
    this.faceSamples = 0;
    this.sampleCount = 0;
    this.blinkCount = 0;
    this.wasBlinking = false;
  }
}
