export function normalizeProjectName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  return name || "未分类";
}

export function groupTasksByProject(tasks) {
  const groups = new Map();
  for (const task of tasks) {
    const project = normalizeProjectName(task.project);
    if (!groups.has(project)) groups.set(project, []);
    groups.get(project).push(task);
  }
  return [...groups].map(([project, items]) => ({
    project,
    items,
    completedCount: items.filter((item) => item.completed).length
  }));
}

export function ensureCurrentTask(tasks) {
  const actionable = tasks.filter((task) => !task.completed);
  const current = actionable.find((task) => task.current);
  const currentId = current?.id || actionable[0]?.id || null;
  return tasks.map((task) => ({
    ...task,
    current: task.id === currentId
  }));
}
