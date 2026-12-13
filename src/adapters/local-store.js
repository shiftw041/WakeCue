import { defaultSettings } from "../core/settings.js";
import { cueLines } from "../core/audio.js";

function persistedSettings(value) {
  const settings = Object.fromEntries(Object.entries(defaultSettings).map(([key, fallback]) =>
    [key, typeof value?.[key] === typeof fallback ? value[key] : fallback]));
  if (settings.promptProvider !== "ollama") settings.promptProvider = "template";
  return settings;
}

const SETTINGS_KEY = "wakecue.settings.v1";
const TASKS_KEY = "wakecue.tasks.v1";
const BASELINE_KEY = "wakecue.baseline.v1";

function safeParse(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

export class LocalStore {
  constructor(storage = localStorage) {
    this.storage = storage;
  }

  loadSettings() {
    const settings = persistedSettings(safeParse(this.storage.getItem(SETTINGS_KEY), {}));
    try { cueLines(settings.cueLines); } catch { settings.cueLines = ""; }
    return settings;
  }

  saveSettings(settings) {
    this.storage.setItem(SETTINGS_KEY, JSON.stringify(persistedSettings(settings)));
  }

  loadTasks() {
    const tasks = safeParse(this.storage.getItem(TASKS_KEY), []);
    return Array.isArray(tasks) ? tasks : [];
  }

  saveTasks(tasks) {
    this.storage.setItem(TASKS_KEY, JSON.stringify(tasks));
  }

  loadBaseline() {
    const baseline = safeParse(this.storage.getItem(BASELINE_KEY), null);
    return baseline?.schemaVersion === 1 && Array.isArray(baseline.windows)
      ? baseline
      : { schemaVersion: 1, windows: [] };
  }

  saveBaseline(baseline) {
    if (!baseline || baseline.schemaVersion !== 1 || !Array.isArray(baseline.windows)) {
      throw new TypeError("Invalid WakeCue baseline");
    }
    this.storage.setItem(BASELINE_KEY, JSON.stringify(baseline));
  }

  createBackup() {
    return {
      schemaVersion: 1,
      product: "WakeCue",
      exportedAt: new Date().toISOString(),
      settings: this.loadSettings(),
      tasks: this.loadTasks(),
      baseline: this.loadBaseline()
    };
  }

  restoreBackup(backup) {
    if (!backup || backup.schemaVersion !== 1 || backup.product !== "WakeCue") {
      throw new TypeError("Unsupported WakeCue backup");
    }
    if (!backup.settings || typeof backup.settings !== "object" || !Array.isArray(backup.tasks)) {
      throw new TypeError("Invalid WakeCue backup");
    }
    const settings = persistedSettings(backup.settings);
    cueLines(settings.cueLines);
    const tasks = backup.tasks.filter((task) => task && typeof task.id === "string" && typeof task.title === "string");
    const baseline = backup.baseline ?? { schemaVersion: 1, windows: [] };
    if (baseline.schemaVersion !== 1 || !Array.isArray(baseline.windows)) {
      throw new TypeError("Invalid WakeCue backup");
    }
    this.saveSettings(settings);
    this.saveTasks(tasks);
    this.saveBaseline(baseline);
    return { settings, tasks, baseline: this.loadBaseline() };
  }

  clear() {
    this.storage.removeItem(SETTINGS_KEY);
    this.storage.removeItem(TASKS_KEY);
    this.storage.removeItem(BASELINE_KEY);
  }
}
