export function normalizeProjectName(value) {
  const name = typeof value === "string"
    ? value.normalize("NFKC").trim().replace(/\s+/g, " ")
    : "";
  return name || "未分类";
}

function projectKey(value) {
  return normalizeProjectName(value).toLocaleLowerCase("zh-CN");
}

export function listProjectNames(tasks) {
  const projects = new Map();
  for (const task of tasks) {
    const project = normalizeProjectName(task?.project);
    const key = projectKey(project);
    if (!projects.has(key)) projects.set(key, project);
  }
  return [...projects.values()];
}

export function resolveProjectName(value, existingProjects = []) {
  const requested = normalizeProjectName(value);
  const key = projectKey(requested);
  return existingProjects.find((project) => projectKey(project) === key) || requested;
}

export function filterProjectNames(projects, query = "") {
  const term = String(query || "").normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  return [...new Map(projects.map((project) => [projectKey(project), normalizeProjectName(project)])).values()]
    .filter((project) => !term || project.toLocaleLowerCase("zh-CN").includes(term))
    .sort((left, right) => {
      const leftStarts = left.toLocaleLowerCase("zh-CN").startsWith(term);
      const rightStarts = right.toLocaleLowerCase("zh-CN").startsWith(term);
      if (leftStarts !== rightStarts) return leftStarts ? -1 : 1;
      return left.localeCompare(right, "zh-CN");
    });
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
