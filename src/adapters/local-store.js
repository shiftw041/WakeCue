import { defaultSettings } from "../core/settings.js";

const SETTINGS_KEY = "wakecue.settings.v1";
const TASKS_KEY = "wakecue.tasks.v1";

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
    return { ...defaultSettings, ...safeParse(this.storage.getItem(SETTINGS_KEY), {}) };
  }

  saveSettings(settings) {
    this.storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  loadTasks() {
    const tasks = safeParse(this.storage.getItem(TASKS_KEY), []);
    return Array.isArray(tasks) ? tasks : [];
  }

  saveTasks(tasks) {
    this.storage.setItem(TASKS_KEY, JSON.stringify(tasks));
  }

  clear() {
    this.storage.removeItem(SETTINGS_KEY);
    this.storage.removeItem(TASKS_KEY);
  }
}
