const invoke = globalThis.__TAURI__?.core?.invoke;
const listen = globalThis.__TAURI__?.event?.listen;
const $ = (selector) => document.querySelector(selector);
let payload = { risk: 0, status: "正在监控", monitoring: true, inputSource: "Windows 后台采样", tasks: [], alert: null };
let mode = "idle";
let retractTimer = 0;

function applyMode(nextMode) {
  mode = nextMode;
  $("#overlay-root").dataset.mode = nextMode;
  $("#compact-trigger").setAttribute("aria-expanded", String(nextMode === "expanded" || nextMode === "alert"));
  invoke?.("set_overlay_mode", { mode: nextMode }).catch(() => {});
}

function cancelRetract() {
  clearTimeout(retractTimer);
}

function scheduleRetract() {
  cancelRetract();
  if (mode === "expanded" || mode === "alert") return;
  retractTimer = setTimeout(() => applyMode("idle"), 850);
}

function toggleExpanded() {
  cancelRetract();
  applyMode(mode === "expanded" ? "hover" : "expanded");
}

function render() {
  $("#overlay-risk").textContent = payload.monitoring ? String(payload.risk) : "--";
  $("#overlay-status").textContent = payload.monitoring ? payload.status : "监控已暂停";
  $("#overlay-source").textContent = payload.inputSource;
  const current = payload.tasks.find((task) => task.current) || payload.tasks[0];
  $("#overlay-current-task").textContent = current?.title || "暂无当前任务";
  $("#overlay-task-count").textContent = `${payload.tasks.length} 项待办`;
  $("#overlay-alert").hidden = !payload.alert;
  $("#overlay-alert-copy").textContent = payload.alert || "在吗？";
  $("#overlay-empty").hidden = payload.tasks.length > 0;
  $("#overlay-tasks").hidden = payload.tasks.length === 0;
  $("#overlay-task-list").replaceChildren(...payload.tasks.map((task) => {
    const item = document.createElement("li");
    item.classList.toggle("current", task.current);
    const title = document.createElement("strong");
    title.textContent = task.title;
    const project = document.createElement("span");
    project.textContent = task.project;
    item.append(title, project);
    return item;
  }));
  if (payload.alert && mode !== "alert") applyMode("alert");
  if (!payload.alert && mode === "alert") applyMode("idle");
}

const root = $("#overlay-root");
root.addEventListener("mouseenter", () => {
  cancelRetract();
  if (mode === "idle") applyMode("hover");
});
root.addEventListener("mouseleave", scheduleRetract);
root.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  cancelRetract();
  invoke?.("show_overlay_context_menu", {
    expanded: mode === "expanded",
    monitoring: Boolean(payload.monitoring)
  }).catch(() => {});
});

$("#compact-trigger").addEventListener("click", toggleExpanded);
$("#collapse-overlay").addEventListener("click", (event) => { event.stopPropagation(); applyMode("idle"); });
$("#open-main").addEventListener("click", (event) => { event.stopPropagation(); invoke?.("show_main"); });
document.querySelectorAll("[data-response]").forEach((button) => button.addEventListener("click", () => {
  invoke?.("overlay_response", { action: button.dataset.response });
}));

listen?.("wakecue-overlay-update", (event) => {
  payload = event.payload;
  render();
});
listen?.("wakecue-overlay-toggle-tasks", toggleExpanded);

render();
