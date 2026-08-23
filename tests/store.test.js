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
