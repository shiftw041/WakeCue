import test from "node:test";
import assert from "node:assert/strict";
import { ensureCurrentTask, groupTasksByProject } from "../src/core/tasks.js";

test("tasks are grouped by project while preserving project order", () => {
  const groups = groupTasksByProject([
    { id: "1", project: "WakeCue", title: "提醒设置", completed: true },
    { id: "2", project: "论文", title: "补实验" },
    { id: "3", project: "WakeCue", title: "录音" }
  ]);
  assert.deepEqual(groups.map((group) => group.project), ["WakeCue", "论文"]);
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[0].completedCount, 1);
});

test("tasks without a project use the unclassified group", () => {
  const [group] = groupTasksByProject([{ id: "1", title: "整理桌面" }]);
  assert.equal(group.project, "未分类");
});

test("current task always points to an incomplete item", () => {
  const tasks = ensureCurrentTask([
    { id: "1", title: "已完成", completed: true, current: true },
    { id: "2", title: "下一项", completed: false }
  ]);
  assert.equal(tasks[0].current, false);
  assert.equal(tasks[1].current, true);
});
