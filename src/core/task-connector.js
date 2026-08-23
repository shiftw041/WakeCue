import { normalizeProjectName, resolveProjectName } from "./tasks.js";

function clean(value, maximumLength) {
  return String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, maximumLength);
}

function taskKey(project, title) {
  return `${normalizeProjectName(project).toLocaleLowerCase("zh-CN")}\u0000${clean(title, 80).toLocaleLowerCase("zh-CN")}`;
}

export function createTaskConnectorDocument(tasks, sourceId = "wakecue-file") {
  const projects = new Map();
  for (const task of tasks) {
    const project = normalizeProjectName(task.project);
    if (!projects.has(project)) projects.set(project, []);
    projects.get(project).push({
      externalId: clean(task.externalId || task.id, 160),
      title: clean(task.title, 80),
      nextAction: clean(task.nextAction, 100),
      completed: Boolean(task.completed)
    });
  }
  return {
    schemaVersion: 1,
    product: "WakeCue",
    kind: "task-connector",
    source: { id: clean(sourceId, 80) || "wakecue-file" },
    exportedAt: new Date().toISOString(),
    projects: [...projects].map(([name, projectTasks]) => ({ name, tasks: projectTasks }))
  };
}

export function importTaskConnectorDocument(document, existingTasks, { idFactory = () => crypto.randomUUID(), now = () => Date.now() } = {}) {
  if (document?.schemaVersion !== 1 || document.product !== "WakeCue" || document.kind !== "task-connector" || !Array.isArray(document.projects)) {
    throw new TypeError("任务连接文件无效");
  }
  const sourceId = clean(document.source?.id, 80) || "external";
  const result = [...existingTasks];
  const existingProjects = result.map((task) => normalizeProjectName(task.project));
  const byExternalId = new Map(result
    .map((task, index) => task.connector?.externalId ? [`${task.connector.sourceId}\u0000${task.connector.externalId}`, index] : null)
    .filter(Boolean));
  const byTaskKey = new Set(result.map((task) => taskKey(task.project, task.title)));
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const projectRecord of document.projects) {
    if (!projectRecord || !Array.isArray(projectRecord.tasks)) continue;
    const project = resolveProjectName(projectRecord.name, existingProjects);
    for (const item of projectRecord.tasks) {
      const title = clean(item?.title, 80);
      if (!title) {
        skipped += 1;
        continue;
      }
      const externalId = clean(item.externalId, 160) || `${project}:${title}`;
      const externalKey = `${sourceId}\u0000${externalId}`;
      const connector = { sourceId, externalId };
      const normalized = {
        project,
        title,
        nextAction: clean(item.nextAction || item.description, 100),
        completed: Boolean(item.completed),
        connector
      };
      if (byExternalId.has(externalKey)) {
        const index = byExternalId.get(externalKey);
        result[index] = { ...result[index], ...normalized, current: result[index].current && !normalized.completed };
        updated += 1;
      } else if (byTaskKey.has(taskKey(project, title))) {
        skipped += 1;
      } else {
        result.push({ id: idFactory(), ...normalized, current: false, createdAt: now() });
        byExternalId.set(externalKey, result.length - 1);
        byTaskKey.add(taskKey(project, title));
        added += 1;
      }
    }
  }
  return Object.freeze({ tasks: result, added, updated, skipped });
}
