const DEFAULT_ENDPOINT = "https://api.todoist.com/api/v1";

function clean(value, maximumLength) {
  return String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, maximumLength);
}

function pageItems(payload) {
  if (Array.isArray(payload)) return { items: payload, nextCursor: null };
  return {
    items: Array.isArray(payload?.results) ? payload.results : [],
    nextCursor: payload?.next_cursor || null
  };
}

export class TodoistClient {
  constructor({ fetcher = fetch, endpoint = DEFAULT_ENDPOINT, timeoutMs = 15_000 } = {}) {
    this.fetcher = (...args) => fetcher(...args);
    this.endpoint = String(endpoint).replace(/\/+$/, "");
    this.timeoutMs = timeoutMs;
  }

  async request(path, token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetcher(`${this.endpoint}${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: controller.signal
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) throw new Error("Todoist 凭据无效或权限不足");
        throw new Error(`Todoist 连接失败（${response.status}）`);
      }
      return response.json();
    } catch (error) {
      if (error?.name === "AbortError") throw new Error("Todoist 响应超时");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async listAll(resource, token) {
    const items = [];
    let cursor = null;
    do {
      const query = new URLSearchParams({ limit: "200" });
      if (cursor) query.set("cursor", cursor);
      const page = pageItems(await this.request(`/${resource}?${query}`, token));
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  async createConnectorDocument(token) {
    const credential = clean(token, 300);
    if (!credential) throw new TypeError("请输入 Todoist API 凭据");
    const [projects, tasks] = await Promise.all([
      this.listAll("projects", credential),
      this.listAll("tasks", credential)
    ]);
    const projectNames = new Map(projects.map((project) => [String(project.id), clean(project.name, 50) || "Todoist"]));
    const grouped = new Map();
    for (const task of tasks) {
      const project = projectNames.get(String(task.project_id)) || "Todoist 收件箱";
      if (!grouped.has(project)) grouped.set(project, []);
      grouped.get(project).push({
        externalId: clean(task.id, 160),
        title: clean(task.content, 80),
        nextAction: clean(task.description, 100),
        completed: Boolean(task.is_completed || task.checked)
      });
    }
    return {
      schemaVersion: 1,
      product: "WakeCue",
      kind: "task-connector",
      source: { id: "todoist" },
      projects: [...grouped].map(([name, projectTasks]) => ({ name, tasks: projectTasks }))
    };
  }
}
