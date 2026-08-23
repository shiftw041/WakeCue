import { BrowserInputAdapter } from "./adapters/browser-input.js";
import { LocalStore } from "./adapters/local-store.js";
import { AlertnessEstimator } from "./core/estimator.js";
import { FeatureWindow } from "./core/features.js";
import { InterventionPolicy, PolicyState } from "./core/policy.js";
import { MODES } from "./core/settings.js";
import { PluginRegistry } from "./plugins/registry.js";
import { templatePromptsPlugin } from "./plugins/template-prompts.js";

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
const store = new LocalStore();
const registry = new PluginRegistry();
const features = new FeatureWindow();
const estimator = new AlertnessEstimator();
const input = new BrowserInputAdapter(window);
const initialSettings = store.loadSettings();
const policy = new InterventionPolicy({
  nudgeTimeoutMs: initialSettings.nudgeTimeoutSeconds * 1_000,
  noResponseAction: initialSettings.noResponseAction
});

registry.install(templatePromptsPlugin);

const state = {
  settings: initialSettings,
  tasks: store.loadTasks(),
  currentFeatures: features.snapshot(performance.now()),
  estimate: { status: "insufficient-data", risk: 0, confidence: 0, reasons: [] },
  sessionStartedAt: Date.now(),
  rhythm: Array.from({ length: 18 }, () => ({ keys: 0, mouse: 0 })),
  toastTimer: null,
  lastPolicyState: policy.state
};

function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  store.saveSettings(state.settings);
  policy.configure({
    nudgeTimeoutMs: state.settings.nudgeTimeoutSeconds * 1_000,
    noResponseAction: state.settings.noResponseAction
  });
  renderSettings();
}

function saveTasks(tasks) {
  state.tasks = tasks;
  store.saveTasks(tasks);
  renderTasks();
}

function currentTask() {
  return state.tasks.find((task) => task.current) || null;
}

function setView(name) {
  $$(".view").forEach((view) => {
    const active = view.dataset.view === name;
    view.classList.toggle("active", active);
    view.hidden = !active;
  });
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.viewTarget === name));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function formatRemaining(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function showToast(message) {
  const toast = $("#toast");
  $("p", toast).textContent = message;
  toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { toast.hidden = true; }, 2_400);
}

function playCue() {
  if (!state.settings.soundEnabled) return;
  try {
    const context = new AudioContext();
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.75);
    gain.connect(context.destination);

    [523.25, 659.25].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      oscillator.start(context.currentTime + index * 0.14);
      oscillator.stop(context.currentTime + 0.8);
    });
    setTimeout(() => context.close(), 1_000);
  } catch {
    showToast("当前浏览器暂时无法播放提示音");
  }
}

function setMode(modeId) {
  if (!MODES[modeId]) return;
  saveSettings({ mode: modeId });
  renderModes();
  if (modeId === "quiet") showToast("已切换到免打扰模式");
}

function renderModes() {
  const mode = MODES[state.settings.mode] || MODES.adaptive;
  $("#active-mode-name").textContent = mode.name;
  $("#active-mode-description").textContent = mode.short;
  $("#active-mode-symbol").textContent = mode.id === "reading" ? "▤" : mode.id === "focus" ? "◎" : mode.id === "quiet" ? "◌" : "⌁";
  $$('[data-mode-quick]').forEach((button) => button.classList.toggle("active", button.dataset.modeQuick === mode.id));

  const symbols = { adaptive: "⌁", reading: "▤", focus: "◎", quiet: "◌" };
  $("#mode-grid").replaceChildren(...Object.values(MODES).map((item) => {
    const card = document.createElement("button");
    card.className = `card mode-option${item.id === mode.id ? " selected" : ""}`;
    card.dataset.accent = item.accent;
    card.type = "button";
    card.innerHTML = `<span class="mode-symbol">${symbols[item.id]}</span><h2>${item.name}</h2><p>${item.short}</p>${item.id === mode.id ? '<span class="selected-check">✓</span>' : ""}`;
    card.addEventListener("click", () => setMode(item.id));
    return card;
  }));
}

function renderProfile() {
  const nickname = state.settings.nickname.trim();
  $("#profile-name").textContent = nickname || "未设置称呼";
  $("#profile-role").textContent = state.settings.role;
  $("#profile-avatar").textContent = nickname ? [...nickname][0] : "醒";
  $("#nickname-input").value = state.settings.nickname;
  $("#role-select").value = state.settings.role;
  $("#sound-enabled").checked = state.settings.soundEnabled;
}

function renderSettings() {
  renderProfile();
  renderModes();
  const timeout = Number(state.settings.nudgeTimeoutSeconds);
  const noResponseAction = ["escalate", "rest", "dnd"].includes(state.settings.noResponseAction)
    ? state.settings.noResponseAction
    : "escalate";
  $("#nudge-timeout").value = String([3, 5, 8].includes(timeout) ? timeout : 5);
  $("#no-response-action").value = noResponseAction;
  $("#flow-timeout-copy").textContent = $("#nudge-timeout").value + " 秒内确认自己还在";
  const noResponseCopy = {
    escalate: ["任务复位", "未响应时唤回当前任务"],
    rest: ["短暂休息", "未响应时开始 5 分钟休息"],
    dnd: ["免打扰", "未响应后暂停提醒 30 分钟"]
  };
  $("#flow-no-response-title").textContent = noResponseCopy[noResponseAction][0];
  $("#flow-no-response-copy").textContent = noResponseCopy[noResponseAction][1];
  const active = state.settings.monitoring;
  $("#monitor-toggle").classList.toggle("active", active);
  $("#monitor-toggle").setAttribute("aria-checked", String(active));
  $("#monitor-subtitle").textContent = active ? "仅分析本窗口的键鼠节奏" : "监控已暂停";
}

function renderTasks() {
  $("#task-count").textContent = String(state.tasks.length);
  const list = $("#task-list");
  list.replaceChildren();

  if (!state.tasks.length) {
    const empty = document.createElement("div");
    empty.className = "task-list-empty";
    empty.textContent = "还没有任务。先添加一件今天要推进的事。";
    list.append(empty);
  }

  for (const task of state.tasks) {
    const item = document.createElement("div");
    item.className = `task-item${task.current ? " current" : ""}`;
    const radio = document.createElement("button");
    radio.className = "task-radio";
    radio.type = "button";
    radio.ariaLabel = `设为当前任务：${task.title}`;
    radio.addEventListener("click", () => saveTasks(state.tasks.map((entry) => ({ ...entry, current: entry.id === task.id }))));

    const copy = document.createElement("div");
    copy.className = "task-copy";
    const title = document.createElement("strong");
    title.textContent = task.title;
    const next = document.createElement("span");
    next.textContent = task.nextAction || "尚未填写下一步动作";
    copy.append(title, next);

    const actions = document.createElement("div");
    actions.className = "task-actions";
    const complete = document.createElement("button");
    complete.type = "button";
    complete.textContent = "✓";
    complete.title = "完成任务";
    complete.addEventListener("click", () => {
      const remaining = state.tasks.filter((entry) => entry.id !== task.id);
      if (task.current && remaining.length) remaining[0] = { ...remaining[0], current: true };
      saveTasks(remaining);
      showToast("任务已完成");
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "删除任务";
    remove.addEventListener("click", () => saveTasks(state.tasks.filter((entry) => entry.id !== task.id)));
    actions.append(complete, remove);
    item.append(radio, copy, actions);
    list.append(item);
  }

  const slot = $("#current-task-slot");
  const activeTask = currentTask();
  if (!activeTask) {
    slot.className = "empty-task";
    slot.innerHTML = '<div class="empty-icon">↗</div><strong>先定一件要推进的事</strong><p>任务会成为困顿时把思路拉回来的锚点。</p><button class="secondary-button">添加任务</button>';
    $("button", slot).addEventListener("click", () => setView("tasks"));
  } else {
    slot.className = "current-task";
    slot.replaceChildren();
    const status = document.createElement("span");
    status.className = "current-task-status";
    status.textContent = "正在聚焦";
    const title = document.createElement("h3");
    title.textContent = activeTask.title;
    const copy = document.createElement("p");
    copy.textContent = "困顿时，醒点会用这项任务帮你恢复上下文。";
    const anchor = document.createElement("div");
    anchor.className = "task-anchor";
    const anchorLabel = document.createElement("span");
    anchorLabel.textContent = "下一步动作";
    const anchorValue = document.createElement("strong");
    anchorValue.textContent = activeTask.nextAction || "还没有填写，提醒时再决定";
    anchor.append(anchorLabel, anchorValue);
    slot.append(status, title, copy, anchor);
  }
}

function renderExtensions() {
  const cards = [
    { icon: "⌨", name: "页面节奏采样", copy: "当前页面获得焦点时，分析事件类型、时间和相对位移。", status: "已启用" },
    { icon: "✦", name: "本地任务提问", copy: "无需模型，根据当前任务生成短问题。", status: "已启用" },
    { icon: "▣", name: "本地数据仓", copy: "保存模式、称呼和任务，不保存原始输入。", status: "已启用" },
    { icon: "◉", name: "Ollama", copy: "连接本地模型，生成更贴近任务的问题。", status: "待连接", planned: true },
    { icon: "♫", name: "真人短录音", copy: "用熟悉的声音完成第一声点名。", status: "桌面端", planned: true },
    { icon: "↻", name: "任务连接器", copy: "从日历或任务工具同步近期事项。", status: "待连接", planned: true }
  ];
  $("#extension-grid").replaceChildren(...cards.map((item) => {
    const card = document.createElement("article");
    card.className = "card extension-card";
    card.innerHTML = `<div class="extension-icon">${item.icon}</div><span class="extension-status${item.planned ? " planned" : ""}">${item.status}</span><h2>${item.name}</h2><p>${item.copy}</p>`;
    return card;
  }));
}

function renderRhythm() {
  $("#rhythm-bars").replaceChildren(...state.rhythm.map((sample) => {
    const group = document.createElement("div");
    group.className = "rhythm-bar";
    const key = document.createElement("i");
    key.className = "key";
    key.style.height = `${Math.max(3, sample.keys)}%`;
    const mouse = document.createElement("i");
    mouse.className = "mouse";
    mouse.style.height = `${Math.max(3, sample.mouse)}%`;
    group.append(key, mouse);
    return group;
  }));
}

function renderStatus() {
  const { estimate, currentFeatures } = state;
  const riskPercent = Math.round(estimate.risk * 100);
  const calibration = Math.round(estimator.calibrationProgress * 100);
  const descriptions = {
    "insufficient-data": ["数据不足", "继续自然工作。输入事件足够后，醒点才会评估节奏。"],
    calibrating: ["正在建立基线", "继续正常工作，采集足够的节奏数据后会形成个人基线。"],
    stable: ["节奏稳定", "当前节奏接近你的个人基线，无需打扰。"],
    elevated: ["节奏有些下降", estimate.reasons?.join("，") || "连续观察后再决定是否提醒。"]
  };
  const [title, description] = descriptions[estimate.status] || descriptions["insufficient-data"];
  $("#status-title").textContent = state.settings.monitoring ? title : "监控已暂停";
  $("#status-description").textContent = state.settings.monitoring ? description : "恢复后重新分析键鼠节奏。";
  $("#status-score").textContent = estimate.status === "insufficient-data" || estimate.status === "calibrating" ? "--" : String(riskPercent);
  $("#status-ring").style.setProperty("--progress", `${Math.max(4, riskPercent * 3.6)}deg`);
  $("#calibration-value").textContent = `${calibration}%`;
  $("#calibration-progress").style.width = `${calibration}%`;
  $("#metric-events").textContent = String(currentFeatures.eventCount);
  $("#metric-confidence").textContent = `${Math.round(estimate.confidence * 100)}%`;
  $("#metric-session").textContent = formatRemaining(Date.now() - state.sessionStartedAt);
}

function renderPolicy(now = Date.now()) {
  const snapshot = policy.snapshot(now);
  const nudge = $("#nudge");
  const escalation = $("#escalation");
  const banner = $("#state-banner");

  nudge.hidden = snapshot.state !== PolicyState.NUDGE;
  escalation.hidden = snapshot.state !== PolicyState.ESCALATED;
  banner.hidden = ![PolicyState.RESTING, PolicyState.DND].includes(snapshot.state);

  if (snapshot.state === PolicyState.NUDGE) {
    $("#nudge-countdown").textContent = String(Math.max(0, Math.ceil(snapshot.remainingMs / 1000)));
    $("#nudge-address").textContent = state.settings.nickname ? `${state.settings.nickname}，在吗？` : "在吗？";
  }

  if (snapshot.state === PolicyState.ESCALATED) {
    const promptProvider = registry.getProvider("prompt-provider");
    const prompt = promptProvider.generate({ nickname: state.settings.nickname, task: currentTask() });
    $("#escalation-title").textContent = prompt.cue;
    $("#wake-question").textContent = prompt.question;
    if (state.lastPolicyState !== PolicyState.ESCALATED) setTimeout(() => $("#wake-answer").focus(), 50);
  }

  if (snapshot.state === PolicyState.RESTING) {
    $("#banner-title").textContent = "正在休息";
    $("#banner-subtitle").textContent = `${formatRemaining(snapshot.remainingMs)} 后恢复监控`;
  } else if (snapshot.state === PolicyState.DND) {
    $("#banner-title").textContent = "免打扰中";
    $("#banner-subtitle").textContent = `${formatRemaining(snapshot.remainingMs)} 后恢复提醒`;
  }

  if (snapshot.state === PolicyState.NUDGE && state.lastPolicyState !== PolicyState.NUDGE) playCue();
  state.lastPolicyState = snapshot.state;
}

function handleResponse(action) {
  policy.respond(action);
  if (action === "rest") showToast("先离开屏幕休息一下");
  if (action === "dnd") showToast("30 分钟内不再主动提醒");
  if (action === "continue") showToast("收到，继续监控");
  renderPolicy();
}

function evaluateWindow() {
  const snapshot = features.snapshot(performance.now());
  state.currentFeatures = snapshot;

  if (snapshot.sufficientData && estimator.calibrationProgress < 1) estimator.addBaseline(snapshot);
  state.estimate = estimator.estimate(snapshot);

  const keyIntensity = Math.min(100, snapshot.keyRate / 1.3);
  const mouseIntensity = Math.min(100, snapshot.mouseRate / 5);
  state.rhythm = [...state.rhythm.slice(1), { keys: keyIntensity, mouse: mouseIntensity }];

  if (state.settings.monitoring && !["quiet", "reading"].includes(state.settings.mode)) {
    policy.observe(state.estimate);
  }
  renderStatus();
  renderRhythm();
  renderPolicy();
}

function updateClock() {
  const now = new Date();
  $("#clock-time").textContent = now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  $("#clock-date").textContent = now.toLocaleDateString("zh-CN", { month: "short", day: "numeric", weekday: "short" });
  const hour = now.getHours();
  $("#greeting").textContent = hour < 6 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 19 ? "下午好" : "晚上好";
  renderStatus();
  policy.tick(Date.now());
  renderPolicy(Date.now());
}

$$('[data-view-target]').forEach((button) => button.addEventListener("click", () => setView(button.dataset.viewTarget)));
$$('[data-mode-quick]').forEach((button) => button.addEventListener("click", () => setMode(button.dataset.modeQuick)));

$("#monitor-toggle").addEventListener("click", () => {
  const monitoring = !state.settings.monitoring;
  saveSettings({ monitoring });
  if (monitoring) {
    input.start();
    policy.respond("resume");
    state.sessionStartedAt = Date.now();
    showToast("清醒监控已恢复");
  } else {
    input.stop();
    policy.respond("pause");
    showToast("清醒监控已暂停");
  }
  renderPolicy();
});

$("#test-reminder").addEventListener("click", () => {
  policy.trigger("manual", Date.now(), { force: true });
  renderPolicy();
});

$("#nudge-more").addEventListener("click", () => {
  const choice = $(".dnd-choice");
  choice.hidden = !choice.hidden;
});

$$('[data-response]').forEach((button) => button.addEventListener("click", () => handleResponse(button.dataset.response)));
$("#resume-monitoring").addEventListener("click", () => { policy.respond("resume"); renderPolicy(); showToast("已恢复清醒监控"); });
$("#preview-sound").addEventListener("click", playCue);

$("#task-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const title = $("#task-title").value.trim();
  const nextAction = $("#task-next-action").value.trim();
  if (!title) return;
  const task = { id: crypto.randomUUID(), title, nextAction, current: !currentTask(), createdAt: Date.now() };
  saveTasks([task, ...state.tasks]);
  event.currentTarget.reset();
  showToast(task.current ? "已设为当前任务" : "任务已添加");
});

$("#profile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  saveSettings({
    nickname: $("#nickname-input").value.trim(),
    role: $("#role-select").value,
    soundEnabled: $("#sound-enabled").checked
  });
  showToast("提醒角色已保存");
});

$("#alert-settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  saveSettings({
    nudgeTimeoutSeconds: Number($("#nudge-timeout").value),
    noResponseAction: $("#no-response-action").value
  });
  showToast("提醒节奏已保存");
});

$("#wake-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const answer = $("#wake-answer").value.trim();
  if (!answer) return;
  const task = currentTask();
  if (task) saveTasks(state.tasks.map((entry) => entry.id === task.id ? { ...entry, nextAction: answer } : entry));
  $("#wake-answer").value = "";
  policy.respond("continue");
  renderPolicy();
  showToast("两分钟，只做这一步");
});

$("#clear-local-data").addEventListener("click", () => {
  if (!window.confirm("清空称呼、设置和任务，并重新开始基线校准？")) return;
  store.clear();
  window.location.reload();
});

input.subscribe((event) => features.add(event));
if (state.settings.monitoring) input.start();
else policy.respond("pause");

renderSettings();
renderTasks();
renderExtensions();
renderRhythm();
renderStatus();
renderPolicy();
updateClock();

setInterval(updateClock, 1_000);
setInterval(evaluateWindow, 10_000);
