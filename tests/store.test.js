import test from "node:test";
import assert from "node:assert/strict";
import { LocalStore } from "../src/adapters/local-store.js";

class MemoryStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, value); }
  removeItem(key) { this.values.delete(key); }
}

test("local store persists settings and tasks", () => {
  const store = new LocalStore(new MemoryStorage());
  store.saveSettings({ mode: "reading", nickname: "小林" });
  store.saveTasks([{ id: "1", title: "测试", current: true }]);
  assert.equal(store.loadSettings().mode, "reading");
  assert.equal(store.loadSettings().nickname, "小林");
  assert.equal(store.loadTasks()[0].title, "测试");
});

test("local store recovers from malformed data", () => {
  const storage = new MemoryStorage();
  storage.setItem("wakecue.tasks.v1", "not-json");
  const store = new LocalStore(storage);
  assert.deepEqual(store.loadTasks(), []);
});

test("local store exports and restores a versioned backup", () => {
  const source = new LocalStore(new MemoryStorage());
  source.saveSettings({ mode: "focus", nickname: "阿醒" });
  source.saveTasks([{ id: "1", title: "完成报告", project: "工作" }]);
  const backup = source.createBackup();

  const target = new LocalStore(new MemoryStorage());
  const restored = target.restoreBackup(backup);
  assert.equal(restored.settings.mode, "focus");
  assert.equal(restored.tasks[0].project, "工作");
});

test("local store rejects unknown backup formats", () => {
  const store = new LocalStore(new MemoryStorage());
  assert.throws(() => store.restoreBackup({ schemaVersion: 2, product: "WakeCue" }), TypeError);
});
