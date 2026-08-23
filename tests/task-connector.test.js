import test from "node:test";
import assert from "node:assert/strict";
import { createTaskConnectorDocument, importTaskConnectorDocument } from "../src/core/task-connector.js";

test("task file connector exports project groups without internal-only fields", () => {
  const document = createTaskConnectorDocument([{ id: "1", project: "WakeCue", title: "连接模型", nextAction: "先检测服务", completed: false, current: true }]);
  assert.equal(document.kind, "task-connector");
  assert.equal(document.projects[0].name, "WakeCue");
  assert.equal(document.projects[0].tasks[0].title, "连接模型");
  assert.equal("current" in document.projects[0].tasks[0], false);
});

test("task connector import adds, updates, and skips deterministically", () => {
  const document = {
    schemaVersion: 1,
    product: "WakeCue",
    kind: "task-connector",
    source: { id: "todoist" },
    projects: [{ name: "工作", tasks: [
      { externalId: "remote-1", title: "写报告", description: "补摘要" },
      { externalId: "remote-2", title: "已有任务" },
      { externalId: "", title: "" }
    ] }]
  };
  const first = importTaskConnectorDocument(document, [{ id: "local", project: "工作", title: "已有任务", completed: false }], { idFactory: () => "new", now: () => 100 });
  assert.deepEqual({ added: first.added, updated: first.updated, skipped: first.skipped }, { added: 1, updated: 0, skipped: 2 });
  assert.equal(first.tasks[1].connector.externalId, "remote-1");

  document.projects[0].tasks[0].description = "补结论";
  const second = importTaskConnectorDocument(document, first.tasks, { idFactory: () => "unused", now: () => 200 });
  assert.equal(second.updated, 1);
  assert.equal(second.tasks[1].nextAction, "补结论");
});

test("task connector rejects unrelated JSON", () => {
  assert.throws(() => importTaskConnectorDocument({ schemaVersion: 1 }, []), /无效/);
});
