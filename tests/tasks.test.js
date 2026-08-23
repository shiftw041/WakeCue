import test from "node:test";
import assert from "node:assert/strict";
import { ensureCurrentTask, filterProjectNames, groupTasksByProject, listProjectNames, resolveProjectName } from "../src/core/tasks.js";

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

test("project selection reuses an existing category despite case and width differences", () => {
  const projects = ["WakeCue", "实习准备"];
  assert.equal(resolveProjectName(" wakecue ", projects), "WakeCue");
  assert.equal(resolveProjectName("ＷａｋｅＣｕｅ", projects), "WakeCue");
});

test("project suggestions show every category and prioritize prefix matches", () => {
  const tasks = [
    { project: "客户工作" },
    { project: "WakeCue" },
    { project: "学习计划" },
    { project: "wakecue" }
  ];
  assert.deepEqual(listProjectNames(tasks), ["客户工作", "WakeCue", "学习计划"]);
  assert.deepEqual(filterProjectNames(listProjectNames(tasks), "学"), ["学习计划"]);
  assert.deepEqual(filterProjectNames(["深度学习", "学习计划"], "学习"), ["学习计划", "深度学习"]);
});
