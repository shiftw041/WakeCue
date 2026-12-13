import { createInputAdapter } from "./adapters/browser-input.js";
import { AudioStore } from "./adapters/audio-store.js";
import { desktopAwareFetch } from "./adapters/desktop-fetch.js";
import { desktopInvoke, isDesktopRuntime, listenDesktop } from "./adapters/desktop-runtime.js";
import { LocalStore } from "./adapters/local-store.js";
import { OllamaClient, normalizeOllamaEndpoint } from "./adapters/ollama-client.js";
import { TodoistClient } from "./adapters/todoist-client.js";
import { VisionLab } from "./adapters/vision-lab.js";
import { chooseDefaultVoiceCue, cueLines, DEFAULT_VOICE_CUES, validateCueMetadata } from "./core/audio.js";
import { chatConfig, chatPrompt, createChatPromptsPlugin, EXAMPLE_TASK } from "./plugins/chat-prompts.js";
import { AlertnessEstimator } from "./core/estimator.js";
import { FeatureWindow } from "./core/features.js";
import { InterventionPolicy, PolicyState } from "./core/policy.js";
import { isPossiblyAway, normalizeAwayTimeoutMinutes } from "./core/presence.js";
import { MODES } from "./core/settings.js";
import { pickQuestion } from "./core/question.js";
import { createTaskConnectorDocument, importTaskConnectorDocument } from "./core/task-connector.js";
import { ensureCurrentTask, filterProjectNames, groupTasksByProject, listProjectNames, normalizeProjectName, resolveProjectName } from "./core/tasks.js";
import { createOllamaPromptsPlugin } from "./plugins/ollama-prompts.js";
import { PluginRegistry } from "./plugins/registry.js";
import { templatePromptsPlugin } from "./plugins/template-prompts.js";

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
const store = new LocalStore();
const audioStore = new AudioStore();
const ollamaClient = new OllamaClient({ fetcher: desktopAwareFetch });
const todoistClient = new TodoistClient({ fetcher: desktopAwareFetch });
const registry = new PluginRegistry();
const features = new FeatureWindow();
const estimator = new AlertnessEstimator({ baseline: store.loadBaseline() });
const input = createInputAdapter(window);
const visionLab = new VisionLab({
  video: $("#vision-preview"),
  onUpdate: renderVisionLabUpdate,
  onFinish: renderVisionLabSummary
});
const initialSettings = store.loadSettings();
const policy = new InterventionPolicy({
  nudgeTimeoutMs: initialSettings.nudgeTimeoutSeconds * 1_000,
  noResponseAction: initialSettings.noResponseAction
});

let sessionChat = null;
let connectionAttempt = 0;
registry.install(createChatPromptsPlugin(desktopInvoke, () => sessionChat));
registry.install(templatePromptsPlugin);
registry.install(createOllamaPromptsPlugin({
  client: ollamaClient,
  getConfig: () => ({
    endpoint: state.settings.ollamaEndpoint,
    model: state.settings.ollamaModel
  })
}));

const state = {
  settings: initialSettings,
  tasks: ensureCurrentTask(store.loadTasks()),
  currentFeatures: features.snapshot(performance.now()),
  estimate: { status: "insufficient-data", risk: 0, confidence: 0, reasons: [] },
  sessionStartedAt: Date.now(),
  rhythm: Array.from({ length: 12 }, () => ({ keys: 0, mouse: 0 })),
  toastTimer: null,
  lastPolicyState: policy.state,
  cueRecord: null,
  cueUrl: null,
  lastDefaultCueIndex: -1,
  cueDiagnostic: "",
  wellnessKind: null,
  sedentaryDueAt: 0,
  waterDueAt: 0,
  foreground: input.isForeground(),
  ollamaModels: [],
  ollamaConnection: "idle",
  ollamaMessage: "尚未检测本机服务。",
  modelTestResult: "",
  todoistDocument: null,
  connectorMessage: "任务文件可随时导入或导出。",
  modelPromptRequest: 0,
  desktopInfo: null,
  cameraFacePresent: undefined,
  cameraSampledAt: 0
};

function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  store.saveSettings(state.settings);
  policy.configure({
    nudgeTimeoutMs: state.settings.nudgeTimeoutSeconds * 1_000,
    noResponseAction: state.settings.noResponseAction
  });
  renderSettings();
  updateDesktopOverlay();
}

function saveTasks(tasks) {
  state.tasks = ensureCurrentTask(tasks);
  store.saveTasks(state.tasks);
  renderTasks();
  updateDesktopOverlay();
}

function currentTask() {
  return state.tasks.find((task) => task.current && !task.completed) || null;
}

function renderProjectSuggestions(query = "") {
  const list = $("#task-project-suggestions");
  const projects = filterProjectNames(listProjectNames(state.tasks), query);
  list.replaceChildren(...projects.map((project) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = project;
    button.className = "project-suggestion";
    button.addEventListener("click", () => {
      $("#edit-task-project").value = project;
      renderProjectSuggestions(project);
      $("#edit-task-project").focus();
    });
    return button;
  }));
  list.hidden = !projects.length;
  $("#project-suggestion-note").textContent = projects.length
    ? `已有 ${projects.length} 个匹配项目`
    : "保存后会创建新项目";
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

async function playFallbackTone() {
  const context = new AudioContext();
  await context.resume();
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
}

let audioGeneration = 0;
let speechUrl = null;
const speechPlayer = new Audio();

function stopCue() {
  audioGeneration++;
  $("#cue-audio").pause();
  speechPlayer.pause();
  if (speechUrl) URL.revokeObjectURL(speechUrl);
  speechUrl = null;
  if (!isDesktopRuntime()) globalThis.speechSynthesis?.cancel();
}

async function speakLocal(text, index, generation) {
  if (isDesktopRuntime()) {
    const bytes = await desktopInvoke("local_speech", { text, index });
    if (generation !== audioGeneration) return;
    speechUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    speechPlayer.src = speechUrl;
    return speechPlayer.play();
  }
  const voices = globalThis.speechSynthesis?.getVoices().filter(voice => voice.localService && /^zh[-_]/i.test(voice.lang));
  if (!voices?.length) throw new Error("缺少本地中文语音");
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voices[index % voices.length];
  utterance.lang = utterance.voice.lang;
  return new Promise((resolve, reject) => {
    utterance.onstart = resolve;
    utterance.onerror = reject;
    speechSynthesis.speak(utterance);
  });
}

async function playCue(force = false, question = "", draft = null) {
  if (!force && (!state.settings.soundEnabled || (question && !state.settings.readQuestion))) return;
  stopCue();
  const generation = audioGeneration;
  const imported = !draft && !question && state.cueUrl;
  let timer;
  try {
    const start = () => {
      if (imported) {
        const audio = $("#cue-audio");
        audio.currentTime = 0;
        audio.volume = 0.9;
        return audio.play();
      }
      if (question) return speakLocal(question, 0, generation);
      const selected = chooseDefaultVoiceCue(Math.random, state.lastDefaultCueIndex, draft || state.settings);
      state.lastDefaultCueIndex = selected.index;
      state.cueDiagnostic = "点名短句 · " + selected.cue.text;
      renderVoiceCue();
      return speakLocal(selected.cue.text, selected.index, generation);
    };
    await Promise.race([start(), new Promise((_, reject) => { timer = setTimeout(reject, 3000); })]);
  } catch {
    if (generation !== audioGeneration) return;
    stopCue();
    try {
      await playFallbackTone();
      state.cueDiagnostic = imported ? "音频无法播放，已改用双音。" : "本地中文语音不可用，已改用双音。请检查中文语音包。";
    } catch {
      state.cueDiagnostic = "提示音播放失败，请检查音量和输出设备。";
    }
    renderVoiceCue();
  } finally {
    clearTimeout(timer);
  }
}

function formatAudioSize(bytes) {
  return bytes < 1024 ? `${bytes} B` : `${Math.max(0.1, bytes / 1024).toFixed(1)} KB`;
}

function renderVoiceCue() {
  const custom = state.cueRecord;
  const count = cueLines(state.settings.cueLines).length;
  $("#voice-cue-title").textContent = custom ? custom.name : count ? "我的点名短句" : "随机提示语音";
  $("#voice-cue-status").textContent = custom
    ? `${formatAudioSize(custom.size || custom.blob.size)} · 已保存到本机`
    : `${count ? "自定义" : "内置"} ${count || DEFAULT_VOICE_CUES.length} 句 · 本机中文语音`;
  $("#voice-cue-diagnostic").textContent = state.cueDiagnostic || (custom
    ? "点击试听，播放器会直接播放当前保存的提醒音。"
    : "点击试听检查当前设备的声音输出。");
  $("#delete-cue").hidden = !custom;
  $("#cue-audio").hidden = !custom;
}

function setCueRecord(record) {
  const audio = $("#cue-audio");
  audio.pause();
  if (state.cueUrl) URL.revokeObjectURL(state.cueUrl);
  state.cueRecord = record || null;
  state.cueUrl = record?.blob ? URL.createObjectURL(record.blob) : null;
  if (state.cueUrl) audio.src = state.cueUrl;
  else audio.removeAttribute("src");
  audio.load();
  renderVoiceCue();
}

function readAudioDuration(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    const finish = () => URL.revokeObjectURL(url);
    audio.preload = "metadata";
    audio.addEventListener("loadedmetadata", () => {
      const duration = audio.duration;
      finish();
      resolve(duration);
    }, { once: true });
    audio.addEventListener("error", () => {
      finish();
      reject(new TypeError("无法读取音频，请更换 MP3、WAV、M4A 或 WebM 文件"));
    }, { once: true });
    audio.src = url;
  });
}

async function saveCueBlob(blob, name) {
  if (!(blob instanceof Blob)) throw new TypeError("请选择音频文件");
  const duration = await readAudioDuration(blob);
  validateCueMetadata({ type: blob.type, size: blob.size, duration });
  const stored = await audioStore.saveCue(blob, name);
  setCueRecord(stored);
  state.cueDiagnostic = "保存校验完成。点击试听检查声音。";
  renderVoiceCue();
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, encoded] = dataUrl.split(",");
  const type = header.match(/^data:([^;]+);base64$/)?.[1];
  if (!type?.startsWith("audio/") || !encoded) throw new TypeError("备份中的提醒音频无效");
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  return new Blob([bytes], { type });
}

function downloadJson(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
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
  $("#read-question").checked = state.settings.readQuestion;
  $("#read-question").disabled = !state.settings.soundEnabled;
  $("#cue-lines").value = state.settings.cueLines;
}

function renderDesktopRuntime() {
  $("#overlay-enabled").checked = Boolean(state.settings.overlayEnabled);
  $("#autostart-enabled").checked = Boolean(state.desktopInfo?.autostartEnabled ?? state.settings.autostartEnabled);
  $("#close-behavior").value = ["ask", "tray", "exit"].includes(state.settings.closeBehavior)
    ? state.settings.closeBehavior
    : "ask";
  if (!isDesktopRuntime()) {
    $("#desktop-runtime-badge").textContent = "浏览器预览";
    $("#desktop-runtime-badge").classList.remove("ready");
    $("#program-path").textContent = "安装版中可查看";
    $("#data-path").textContent = "安装版中可查看";
    return;
  }
  $("#desktop-runtime-badge").textContent = state.desktopInfo?.installed ? "已安装" : "便携运行";
  $("#desktop-runtime-badge").classList.add("ready");
  $("#program-path").textContent = state.desktopInfo?.executableDirectory || "正在读取";
  $("#data-path").textContent = state.desktopInfo?.dataDirectory || "正在读取";
  $("#launch-uninstaller").hidden = !state.desktopInfo?.uninstallerAvailable;
}

function renderSettings() {
  renderProfile();
  renderModes();
  renderDesktopRuntime();
  const timeout = Number(state.settings.nudgeTimeoutSeconds);
  const noResponseAction = ["escalate", "rest", "dnd"].includes(state.settings.noResponseAction)
    ? state.settings.noResponseAction
    : "escalate";
  $("#nudge-timeout").value = String([3, 5, 8].includes(timeout) ? timeout : 5);
  $("#no-response-action").value = noResponseAction;
  $("#away-timeout").value = String(normalizeAwayTimeoutMinutes(state.settings.awayTimeoutMinutes));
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
  $("#monitor-subtitle").textContent = active
    ? input.isSystemWide ? "Windows 后台聚合采样中" : "浏览器预览仅采样本页面"
    : "监控已暂停";
  $("#signal-note").textContent = input.isSystemWide
    ? "Windows 后台只提供每秒聚合计数，不读取按键内容或窗口信息。"
    : "浏览器预览只统计醒点页面获得焦点时的事件。";
  $("#wellness-runtime-note").textContent = input.isSystemWide
    ? "桌面版隐藏到托盘后继续计时。"
    : "浏览器预览仅在页面打开时计时。";
  $("#sedentary-reminder-enabled").checked = Boolean(state.settings.sedentaryReminderEnabled);
  $("#sedentary-interval").value = String([45, 60, 90].includes(Number(state.settings.sedentaryIntervalMinutes)) ? state.settings.sedentaryIntervalMinutes : 60);
  $("#water-reminder-enabled").checked = Boolean(state.settings.waterReminderEnabled);
  $("#water-interval").value = String([30, 45, 60].includes(Number(state.settings.waterIntervalMinutes)) ? state.settings.waterIntervalMinutes : 45);
  $("#camera-presence-enabled").checked = Boolean(state.settings.cameraPresenceEnabled);
  if ($("#ollama-endpoint")) renderIntegrationSettings();
}

function overlayPayload(policySnapshot = policy.snapshot(Date.now())) {
  const incomplete = state.tasks
    .filter((task) => !task.completed)
    .sort((a, b) => Number(b.current) - Number(a.current))
    .slice(0, 6)
    .map((task) => ({ title: task.title, project: task.project, current: Boolean(task.current) }));
  const alert = policySnapshot.state === PolicyState.NUDGE
    ? state.settings.nickname ? `${state.settings.nickname}，在吗？` : "在吗？"
    : null;
  return {
    risk: Math.max(0, Math.min(100, Math.round(state.estimate.risk * 100))),
    status: $("#status-title")?.textContent || "正在监控",
    monitoring: Boolean(state.settings.monitoring),
    inputSource: input.isSystemWide ? "Windows 后台采样" : "页面采样",
    tasks: incomplete,
    alert
  };
}

function updateDesktopOverlay(policySnapshot = policy.snapshot(Date.now())) {
  if (!isDesktopRuntime()) return;
  desktopInvoke("update_overlay", { payload: overlayPayload(policySnapshot) }).catch(() => {});
}

async function applyDesktopRuntimeSettings() {
  if (!isDesktopRuntime()) return;
  await desktopInvoke("set_close_behavior", { behavior: state.settings.closeBehavior });
  await desktopInvoke("set_overlay_visible", { visible: Boolean(state.settings.overlayEnabled) });
  updateDesktopOverlay();
}

async function initializeDesktopRuntime() {
  if (!isDesktopRuntime()) {
    renderDesktopRuntime();
    return;
  }
  try {
    state.desktopInfo = await desktopInvoke("desktop_runtime_info");
    state.settings = { ...state.settings, autostartEnabled: state.desktopInfo.autostartEnabled };
    store.saveSettings(state.settings);
    await applyDesktopRuntimeSettings();
  } catch (error) {
    showToast(error?.message || "桌面运行信息读取失败");
  }
  await listenDesktop("wakecue-close-requested", () => {
    const dialog = $("#close-app-dialog");
    if (!dialog.open) dialog.showModal();
  });
  await listenDesktop("wakecue-tray-action", (action) => {
    if (action === "toggle-monitoring") $("#monitor-toggle").click();
    if (action === "toggle-overlay") {
      saveSettings({ overlayEnabled: !state.settings.overlayEnabled });
      applyDesktopRuntimeSettings().catch(() => showToast("悬浮窗切换失败"));
    }
    if (action === "hide-overlay") {
      saveSettings({ overlayEnabled: false });
      applyDesktopRuntimeSettings().catch(() => showToast("悬浮窗隐藏失败"));
    }
  });
  await listenDesktop("wakecue-overlay-response", (action) => handleResponse(action));
  renderDesktopRuntime();
}

function resetWellnessSchedule(now = Date.now()) {
  state.sedentaryDueAt = state.settings.sedentaryReminderEnabled
    ? now + Number(state.settings.sedentaryIntervalMinutes) * 60_000
    : 0;
  state.waterDueAt = state.settings.waterReminderEnabled
    ? now + Number(state.settings.waterIntervalMinutes) * 60_000
    : 0;
}

function showWellnessReminder(kind) {
  const content = kind === "sedentary"
    ? { icon: "起", title: "起来活动一下", copy: "伸展肩颈，走动两分钟再回来。" }
    : { icon: "水", title: "该喝水了", copy: "喝几口水，再继续手上的事。" };
  state.wellnessKind = kind;
  $("#wellness-icon").textContent = content.icon;
  $("#wellness-title").textContent = content.title;
  $("#wellness-copy").textContent = content.copy;
  $("#wellness-reminder").hidden = false;
}

function acknowledgeWellnessReminder(now = Date.now()) {
  const kind = state.wellnessKind;
  $("#wellness-reminder").hidden = true;
  state.wellnessKind = null;
  if (kind === "sedentary") state.sedentaryDueAt = now + Number(state.settings.sedentaryIntervalMinutes) * 60_000;
  if (kind === "water") state.waterDueAt = now + Number(state.settings.waterIntervalMinutes) * 60_000;
}

function checkWellnessReminders(now = Date.now()) {
  if (state.wellnessKind || state.settings.mode === "quiet" || policy.snapshot(now).state !== PolicyState.MONITORING) return;
  if (state.sedentaryDueAt && now >= state.sedentaryDueAt) {
    showWellnessReminder("sedentary");
  } else if (state.waterDueAt && now >= state.waterDueAt) {
    showWellnessReminder("water");
  }
}

function renderTasks() {
  const incompleteCount = state.tasks.filter((task) => !task.completed).length;
  $("#task-count").textContent = incompleteCount + " / " + state.tasks.length;
  const projects = listProjectNames(state.tasks);
  $("#project-options").replaceChildren(...projects.map((project) => {
    const option = document.createElement("option");
    option.value = project;
    return option;
  }));
  const list = $("#task-list");
  list.replaceChildren();

  if (!state.tasks.length) {
    const empty = document.createElement("div");
    empty.className = "task-list-empty";
    empty.textContent = "还没有任务。先添加一件今天要推进的事。";
    list.append(empty);
  }

  for (const group of groupTasksByProject(state.tasks)) {
    const projectSection = document.createElement("section");
    projectSection.className = "task-project-group";
    const projectHeading = document.createElement("div");
    projectHeading.className = "task-project-heading";
    const projectTitle = document.createElement("h3");
    projectTitle.textContent = group.project;
    const projectProgress = document.createElement("span");
    projectProgress.textContent = group.completedCount + " / " + group.items.length + " 已完成";
    projectHeading.append(projectTitle, projectProgress);
    projectSection.append(projectHeading);

    for (const task of group.items) {
      const item = document.createElement("div");
      item.className = "task-item" + (task.current ? " current" : "") + (task.completed ? " completed" : "");
      const radio = document.createElement("button");
      radio.className = "task-radio";
      radio.type = "button";
      radio.disabled = Boolean(task.completed);
      radio.ariaLabel = "设为当前任务：" + task.title;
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
      const categorize = document.createElement("button");
      categorize.className = "task-category-button";
      categorize.type = "button";
      categorize.textContent = "分类";
      categorize.title = "调整所属项目";
      categorize.addEventListener("click", () => {
        const dialog = $("#task-project-dialog");
        dialog.dataset.taskId = task.id;
        $("#edit-task-project").value = normalizeProjectName(task.project);
        renderProjectSuggestions();
        dialog.showModal();
        $("#edit-task-project").select();
      });
      const complete = document.createElement("button");
      complete.type = "button";
      complete.textContent = task.completed ? "↺" : "✓";
      complete.title = task.completed ? "恢复事项" : "完成事项";
      complete.addEventListener("click", () => {
        saveTasks(state.tasks.map((entry) => entry.id === task.id
          ? { ...entry, completed: !entry.completed, current: entry.completed ? entry.current : false }
          : entry));
        showToast(task.completed ? "事项已恢复" : "事项已完成");
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = "删除事项";
      remove.addEventListener("click", () => saveTasks(state.tasks.filter((entry) => entry.id !== task.id)));
      actions.append(categorize, complete, remove);
      item.append(radio, copy, actions);
      projectSection.append(item);
    }
    list.append(projectSection);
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
    status.textContent = normalizeProjectName(activeTask.project) + " · 正在聚焦";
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

function providerName() {
  if (sessionChat) return sessionChat.url.startsWith("https:") ? "DeepSeek" : "本机兼容 API";
  return state.settings.promptProvider === "ollama" ? "Ollama" : "本地模板";
}

function renderExtensions() {
  $("#active-provider").textContent = "当前 · " + providerName();
  $("#stop-chat").hidden = !sessionChat && state.settings.promptProvider !== "ollama";
}

function selectProvider(type) {
  connectionAttempt++;
  $("#chat-type").value = type;
  const api = type === "cloud" || type === "loopback";
  $("#chat-status").textContent = "";
  $("#chat-fields").hidden = !api;
  $("#chat-port-row").hidden = type !== "loopback";
  $("#chat-port").disabled = type !== "loopback";
  $("#chat-consent-row").hidden = type !== "cloud";
  $("#chat-consent").checked = false;
  $("#chat-key").value = "";
  $("#chat-key").placeholder = type === "cloud" ? "仅本次运行有效" : "本机服务可留空";
  $("#chat-model").value = type === "cloud" ? "deepseek-flash" : state.settings.ollamaModel;
  $("#ollama-card").hidden = type !== "ollama";
  $("#apply-chat").hidden = !api;
  $("#apply-chat").disabled = api && !isDesktopRuntime();
  $("#apply-chat").textContent = api ? "用示例测试并启用" : "使用本地模板";
  $("#chat-note").textContent = api && !isDesktopRuntime() ? "兼容 API 仅在 Windows 桌面版开放。" : {
    template: "直接根据本机保存的任务和下一步提问。",
    ollama: "在下方检测本机模型并启用。测试使用示例任务「写周报」。",
    loopback: "连接本机 /v1/chat/completions。测试使用示例任务「写周报」，重启后恢复本地模板。",
    cloud: "测试使用示例任务「写周报」。密钥仅本次运行有效，重启后恢复本地模板。"
  }[type];
  renderExtensions();
}

function useTemplate() {
  sessionChat = null;
  saveSettings({ promptProvider: "template" });
  selectProvider("template");
  $("#chat-status").textContent = "已使用本地模板";
}

$("#chat-type").addEventListener("change", event => {
  if (event.target.value === "template") return useTemplate();
  selectProvider(event.target.value);
});
$("#stop-chat").addEventListener("click", useTemplate);
$("#chat-settings").addEventListener("input", () => {
  connectionAttempt++;
  if (sessionChat) {
    sessionChat = null;
    $("#chat-consent").checked = false;
    renderExtensions();
    $("#chat-status").textContent = "原连接已断开，测试通过后启用新配置。";
  }
  $("#apply-chat").disabled = !isDesktopRuntime() && ["loopback", "cloud"].includes($("#chat-type").value);
});
$("#chat-settings").addEventListener("submit", async event => {
  event.preventDefault();
  const type = $("#chat-type").value;
  if (type === "template") return useTemplate();
  if (type === "ollama" || !isDesktopRuntime()) return;
  const attempt = ++connectionAttempt;
  const status = $("#chat-status");
  try {
    const cloud = type === "cloud";
    if (cloud && !$("#chat-consent").checked) throw new Error("请先确认允许发送当前任务");
    const config = chatConfig({ cloud, port: $("#chat-port").valueAsNumber,
      model: $("#chat-model").value, key: $("#chat-key").value });
    $("#apply-chat").disabled = true;
    status.textContent = "正在用示例任务测试…";
    const result = await chatPrompt(desktopInvoke, config, { role: "清醒教练", task: EXAMPLE_TASK });
    if (attempt !== connectionAttempt) return;
    saveSettings({ promptProvider: "template" });
    sessionChat = config;
    $("#chat-key").value = "";
    $("#chat-key").placeholder = config.key ? "已连接 · 密钥仅本次有效" : "本机服务可留空";
    status.textContent = "本次运行已启用 · " + result.question;
    renderExtensions();
  } catch (error) {
    if (attempt === connectionAttempt) status.textContent = error?.message || String(error);
  } finally {
    if (attempt === connectionAttempt) $("#apply-chat").disabled = false;
  }
});

function formatModelSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  return bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;
}

function renderIntegrationSettings() {
  $("#ollama-model-options").replaceChildren(...state.ollamaModels.map((model) => {
    const option = document.createElement("option");
    option.value = model.name;
    option.label = [model.parameterSize, model.quantization, formatModelSize(model.size)].filter(Boolean).join(" · ");
    return option;
  }));
  const ready = state.ollamaConnection === "ready";
  const badge = $("#ollama-badge");
  badge.textContent = ready ? "已连接" : state.ollamaConnection === "checking" ? "检测中" : "待检测";
  badge.classList.toggle("ready", ready);
  $("#ollama-status").textContent = state.ollamaMessage;
  $("#ollama-status").classList.toggle("error", state.ollamaConnection === "error");
  $("#ollama-test-result").textContent = state.modelTestResult;
  $("#ollama-test-result").hidden = !state.modelTestResult;
  $("#connector-status").textContent = state.connectorMessage;
  $("#import-todoist").disabled = !state.todoistDocument;
}

function readOllamaForm() {
  const endpoint = normalizeOllamaEndpoint($("#ollama-endpoint").value);
  const model = $("#ollama-model").value.trim();
  if (!model) throw new TypeError("请选择本地模型");
  return { endpoint, model };
}

async function detectOllama({ silent = false } = {}) {
  let form;
  try {
    form = readOllamaForm();
  } catch (error) {
    state.ollamaConnection = "error";
    state.ollamaMessage = error.message;
    renderIntegrationSettings();
    return false;
  }
  state.ollamaConnection = "checking";
  state.ollamaMessage = "正在读取本机模型列表…";
  renderIntegrationSettings();
  try {
    state.ollamaModels = await ollamaClient.listModels(form.endpoint);
    const selected = state.ollamaModels.find((model) => model.name === form.model || model.name.startsWith(`${form.model}:`));
    state.ollamaConnection = selected ? "ready" : "error";
    state.ollamaMessage = selected
      ? `${selected.name} · ${[selected.parameterSize, selected.quantization, formatModelSize(selected.size)].filter(Boolean).join(" · ")}`
      : `Ollama 已连接，但没有找到 ${form.model}`;
    if (selected && selected.name !== form.model && $("#ollama-model").value.trim() === form.model) $("#ollama-model").value = selected.name;
    renderExtensions();
    renderIntegrationSettings();
    if (!silent) showToast(selected ? "本地模型已连接" : "服务可用，但模型尚未安装");
    return Boolean(selected);
  } catch (error) {
    state.ollamaConnection = "error";
    state.ollamaMessage = error?.message || "无法连接本机 Ollama";
    renderExtensions();
    renderIntegrationSettings();
    if (!silent) showToast("未连接到本机 Ollama");
    return false;
  }
}

async function testOllamaPrompt() {
  const attempt = ++connectionAttempt;
  const form = readOllamaForm();
  state.modelTestResult = "";
  if (!await detectOllama() || attempt !== connectionAttempt) return;
  const model = $("#ollama-model").value.trim();
  state.ollamaMessage = "正在生成测试问题…";
  renderIntegrationSettings();
  const prompt = await ollamaClient.generateWakePrompt({
    endpoint: form.endpoint, model, role: "清醒教练", task: EXAMPLE_TASK
  });
  if (attempt !== connectionAttempt) return;
  if (prompt.usedFallback) throw new Error("模型未按要求提问，保留当前设置");
  sessionChat = null;
  saveSettings({ ollamaEndpoint: form.endpoint, ollamaModel: model, promptProvider: "ollama" });
  state.modelTestResult = prompt.question;
  state.ollamaMessage = "本机模型已启用";
  state.ollamaConnection = "ready";
  renderIntegrationSettings();
  renderExtensions();
}

function importConnectorDocument(document) {
  const result = importTaskConnectorDocument(document, state.tasks);
  saveTasks(result.tasks);
  state.connectorMessage = `已新增 ${result.added} 项，更新 ${result.updated} 项，跳过 ${result.skipped} 项。`;
  renderIntegrationSettings();
  return result;
}

function renderVisionLabUpdate(result) {
  const button = $("#start-vision-test");
  if (["loading", "permission", "preview", "initializing"].includes(result.phase)) {
    button.disabled = true;
    const stateCopy = {
      loading: ["正在加载运行库", "正在加载本地视觉运行库。"],
      permission: ["等待摄像头权限", "请在权限提示中允许使用摄像头。"],
      preview: ["摄像头已连接", "画面已连接，正在加载本地在席模型。"],
      initializing: ["正在初始化模型", "摄像头已连接，正在初始化本地模型。"]
    }[result.phase];
    button.textContent = stateCopy[0];
    $("#vision-status").textContent = stateCopy[1];
    return;
  }

  button.disabled = false;
  button.textContent = visionLab.mode === "presence" ? "停止在席监测" : "结束测试";
  if (typeof result.facePresent === "boolean") {
    state.cameraFacePresent = result.facePresent;
    state.cameraSampledAt = Date.now();
  }
  $("#vision-face").textContent = result.facePresent === undefined ? "正在启动" : result.facePresent ? "已检测" : "未检测";
  $("#vision-blinks").textContent = result.blinkCount === undefined ? "0 次" : `${result.blinkCount} 次`;
  $("#vision-inference").textContent = result.averageInferenceMs === undefined ? "--" : `${result.averageInferenceMs.toFixed(1)} ms`;
  $("#vision-load").textContent = result.estimatedMainThreadShare === undefined ? "--" : `${result.estimatedMainThreadShare.toFixed(1)}%`;
  const prefix = result.remainingSeconds === null ? "在席监测中" : `剩余 ${result.remainingSeconds} 秒`;
  $("#vision-status").textContent = result.leftBlink === undefined
    ? `${prefix}。请正对摄像头。`
    : `${prefix} · ${result.facePresent ? "检测到人" : "未检测到人"} · 左眼 ${result.leftBlink.toFixed(2)} · 右眼 ${result.rightBlink.toFixed(2)}`;
}

function renderVisionLabSummary(summary) {
  const button = $("#start-vision-test");
  button.disabled = false;
  button.textContent = "开始 30 秒测试";
  state.cameraFacePresent = undefined;
  state.cameraSampledAt = 0;
  if (summary.mode === "presence" && summary.reason !== "stopped") {
    saveSettings({ cameraPresenceEnabled: false });
  }
  if (summary.mode === "presence" && summary.reason === "stopped") {
    $("#vision-status").textContent = "摄像头在席判断已关闭。";
    return;
  }
  if (summary.reason === "permission") {
    $("#vision-status").textContent = "摄像头权限未开启，测试没有运行。";
    return;
  }
  if (summary.reason === "permission-timeout") {
    $("#vision-status").textContent = "15 秒内没有确认摄像头权限，测试已安全结束。";
    return;
  }
  if (summary.reason === "device-missing") {
    $("#vision-status").textContent = "未找到可用摄像头。";
    return;
  }
  if (summary.reason === "device-busy") {
    $("#vision-status").textContent = "摄像头正被其他应用占用。关闭占用程序后重试。";
    return;
  }
  if (summary.reason === "runtime-timeout") {
    $("#vision-status").textContent = "本地视觉运行库加载超时。";
    return;
  }
  if (summary.reason === "model-timeout") {
    $("#vision-status").textContent = "本地模型初始化超时，当前环境暂不适合运行这项实验。";
    return;
  }
  if (summary.reason === "unavailable") {
    $("#vision-status").textContent = "视觉模型或摄像头启动失败，请检查设备后重试。";
    return;
  }
  if (!summary.sampleCount) {
    $("#vision-status").textContent = "测试已结束，没有产生有效样本。";
    return;
  }

  $("#vision-face").textContent = `${Math.round(summary.facePresenceRatio * 100)}% 样本`;
  $("#vision-blinks").textContent = `${summary.blinkCount} 次`;
  $("#vision-inference").textContent = `${summary.averageInferenceMs.toFixed(1)} ms`;
  $("#vision-load").textContent = `${summary.estimatedMainThreadShare.toFixed(1)}%`;
  const recommendation = summary.averageInferenceMs <= 45
    ? "当前设备适合每秒 3 次的低频聚合测试。"
    : summary.averageInferenceMs <= 100
      ? "当前设备可以运行，正式接入时应降到每秒 2 次并放入 Worker。"
      : "当前设备负载偏高，建议只检测人脸存在或保持视觉功能关闭。";
  $("#vision-status").textContent = `${summary.reason === "complete" ? "30 秒测试完成。" : "测试已提前结束。"}${recommendation}`;
}

function cameraPresenceIsFresh(now = Date.now()) {
  return state.settings.cameraPresenceEnabled
    && typeof state.cameraFacePresent === "boolean"
    && now - state.cameraSampledAt <= 5_000;
}

function userIsPossiblyAway(snapshot, now = Date.now()) {
  if (!isPossiblyAway(snapshot.idleMs, state.settings.awayTimeoutMinutes)) return false;
  return cameraPresenceIsFresh(now) ? !state.cameraFacePresent : true;
}

function applyCameraPresenceSetting(enabled) {
  if (enabled) {
    if (visionLab.running && visionLab.mode !== "presence") visionLab.stop("stopped");
    if (!visionLab.running) visionLab.start(Number.POSITIVE_INFINITY, { sampleIntervalMs: 1_000, mode: "presence" });
  } else if (visionLab.running && visionLab.mode === "presence") {
    visionLab.stop("stopped");
  }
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
  const possibleAway = userIsPossiblyAway(currentFeatures);
  const descriptions = {
    "insufficient-data": ["数据不足", "继续自然工作。输入事件足够后，醒点才会评估节奏。"],
    "out-of-scope": ["等待当前页面", "浏览器版只在醒点页面获得焦点时采样。切换到其他应用不会被误判为困顿。"],
    "reading-protected": ["阅读保护中", "阅读模式暂停低输入提醒。需要根据键鼠节奏自然触发时，请切换到智能或深度模式。"],
    "possible-away": ["可能离开座位", cameraPresenceIsFresh() ? "摄像头暂未检测到屏幕前有人，当前不会主动提醒。" : `${normalizeAwayTimeoutMinutes(state.settings.awayTimeoutMinutes)} 分钟没有输入，当前不会主动提醒。`],
    calibrating: ["正在建立基线", "继续正常工作，采集足够的节奏数据后会形成个人基线。"],
    stable: ["节奏稳定", "当前节奏接近你的个人基线，无需打扰。"],
    elevated: ["节奏有些下降", estimate.reasons?.join("，") || "连续观察后再决定是否提醒。"]
  };
  const statusKey = state.settings.mode === "reading"
    ? "reading-protected"
    : !state.foreground
      ? "out-of-scope"
      : possibleAway
        ? "possible-away"
        : estimate.status;
  const [title, description] = descriptions[statusKey] || descriptions["insufficient-data"];
  $("#status-title").textContent = state.settings.monitoring ? title : "监控已暂停";
  $("#status-description").textContent = state.settings.monitoring ? description : "恢复后重新分析键鼠节奏。";
  $("#status-score").textContent = ["insufficient-data", "calibrating", "possible-away", "out-of-scope", "reading-protected"].includes(statusKey) ? "--" : String(riskPercent);
  $("#status-ring").style.setProperty("--progress", `${Math.max(4, riskPercent * 3.6)}deg`);
  $("#calibration-value").textContent = `${calibration}%`;
  $("#calibration-progress").style.width = `${calibration}%`;
  $("#metric-events").textContent = String(currentFeatures.eventCount);
  $("#metric-confidence").textContent = `${Math.round(estimate.confidence * 100)}%`;
  $("#metric-session").textContent = formatRemaining(Date.now() - state.sessionStartedAt);
}

function renderSignalDetails() {
  const snapshot = state.currentFeatures;
  $("#signal-key-rate").textContent = Math.round(snapshot.keyRate) + " 次/分";
  $("#signal-mouse-rate").textContent = Math.round(snapshot.mouseRate) + " 次/分";
  $("#signal-action-rate").textContent = Math.round(snapshot.clickRate) + " / " + Math.round(snapshot.scrollRate);
  $("#signal-idle").textContent = snapshot.idleMs === null
    ? "尚无输入"
    : snapshot.idleMs < 1_000
      ? "刚刚"
      : formatRemaining(snapshot.idleMs);
  const remaining = Math.max(0, features.minimumEvents - snapshot.eventCount);
  $("#signal-note").textContent = input.lastError
    ? input.lastError
    : input.isSystemWide
      ? remaining
        ? "Windows 后台聚合采样中；最近一分钟还需 " + remaining + " 个事件才能评估。"
        : "Windows 后台聚合采样正常；风险状态每 5 秒更新。"
      : !state.foreground
    ? "当前页面未获得焦点，浏览器版暂停采样。"
    : remaining
      ? "最近一分钟还需 " + remaining + " 个事件才能评估；频率每秒刷新。"
      : "输入量已满足评估条件；风险状态每 5 秒更新。";
}

function refreshLiveSnapshot() {
  state.foreground = input.isForeground();
  state.currentFeatures = features.snapshot(performance.now());
  renderSignalDetails();
  renderStatus();
}

async function requestModelWakePrompt(template) {
  const requestId = ++state.modelPromptRequest;
  const source = providerName();
  const task = currentTask();
  const plugin = sessionChat ? "chat" : state.settings.promptProvider === "ollama" ? "ollama" : null;
  const provider = plugin && task && registry.getProvider("prompt-provider", `org.wakecue.${plugin}-prompts`);
  $("#question-source").textContent = provider ? "本地问题 · 正在获取模型提问" : "本地模板";
  const question = await pickQuestion(provider && (() => provider.generate({
    nickname: state.settings.nickname, role: state.settings.role, task
  })));
  if (requestId !== state.modelPromptRequest || policy.state !== PolicyState.ESCALATED) return;
  const typing = Boolean($("#wake-answer").value);
  const useModel = question && !typing && task === currentTask();
  $("#question-source").textContent = useModel ? source : provider && !question ? "模型未及时返回有效问题 · 本地模板" : "本地模板";
  if (useModel) $("#wake-question").textContent = question;
  if (!typing) playCue(false, useModel ? question : template.question);
}

function renderPolicy(now = Date.now()) {
  const snapshot = policy.snapshot(now);
  const previousState = state.lastPolicyState;
  const nudge = $("#nudge");
  const escalation = $("#escalation");
  const banner = $("#state-banner");

  if (previousState !== snapshot.state && [PolicyState.NUDGE, PolicyState.ESCALATED].includes(previousState)) {
    stopCue();
    state.modelPromptRequest++;
  }
  nudge.hidden = snapshot.state !== PolicyState.NUDGE;
  escalation.hidden = snapshot.state !== PolicyState.ESCALATED;
  banner.hidden = ![PolicyState.RESTING, PolicyState.DND].includes(snapshot.state);

  if (snapshot.state === PolicyState.NUDGE) {
    $("#nudge-countdown").textContent = String(Math.max(0, Math.ceil(snapshot.remainingMs / 1000)));
    $("#nudge-address").textContent = state.settings.nickname ? `${state.settings.nickname}，在吗？` : "在吗？";
  }

  if (snapshot.state === PolicyState.ESCALATED && previousState !== PolicyState.ESCALATED) {
    const promptProvider = registry.getProvider("prompt-provider", "org.wakecue.template-prompts");
    const prompt = promptProvider.generate({ nickname: state.settings.nickname, task: currentTask() });
    $("#escalation-title").textContent = prompt.cue;
    $("#wake-question").textContent = prompt.question;
    $("#wake-answer").value = "";
    requestModelWakePrompt(prompt);
    setTimeout(() => $("#wake-answer").focus(), 50);
    if (isDesktopRuntime()) desktopInvoke("show_main").catch(() => {});
  }

  if (snapshot.state === PolicyState.RESTING) {
    $("#banner-title").textContent = "正在休息";
    $("#banner-subtitle").textContent = `${formatRemaining(snapshot.remainingMs)} 后恢复监控`;
  } else if (snapshot.state === PolicyState.DND) {
    $("#banner-title").textContent = "免打扰中";
    $("#banner-subtitle").textContent = `${formatRemaining(snapshot.remainingMs)} 后恢复提醒`;
  }

  if (snapshot.state === PolicyState.NUDGE && previousState !== PolicyState.NUDGE) {
    playCue();
    if (isDesktopRuntime()) desktopInvoke("set_overlay_visible", { visible: true }).catch(() => {});
  }
  if (previousState === PolicyState.NUDGE && snapshot.state !== PolicyState.NUDGE && !state.settings.overlayEnabled && isDesktopRuntime()) {
    desktopInvoke("set_overlay_visible", { visible: false }).catch(() => {});
  }
  state.lastPolicyState = snapshot.state;
  updateDesktopOverlay(snapshot);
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
  state.foreground = input.isForeground();

  if (state.foreground && snapshot.sufficientData && estimator.calibrationProgress < 1 && estimator.addBaseline(snapshot)) {
    store.saveBaseline(estimator.exportBaseline());
  }
  state.estimate = estimator.estimate(snapshot);

  const keyIntensity = Math.min(100, snapshot.keyRate / 1.3);
  const mouseIntensity = Math.min(100, snapshot.mouseRate / 5);
  state.rhythm = [...state.rhythm.slice(1), { keys: keyIntensity, mouse: mouseIntensity }];

  const possibleAway = userIsPossiblyAway(snapshot);
  if (state.settings.monitoring && state.foreground && !possibleAway && !["quiet", "reading"].includes(state.settings.mode)) {
    policy.observe(state.estimate);
  } else if (state.settings.monitoring && (!state.foreground || possibleAway)) {
    policy.observe({ status: "insufficient-data", risk: 0, confidence: 0 });
  }
  renderStatus();
  renderSignalDetails();
  renderRhythm();
  renderPolicy();
}

function updateClock() {
  const now = new Date();
  $("#clock-time").textContent = now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  $("#clock-date").textContent = now.toLocaleDateString("zh-CN", { month: "short", day: "numeric", weekday: "short" });
  const hour = now.getHours();
  $("#greeting").textContent = hour < 6 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 19 ? "下午好" : "晚上好";
  refreshLiveSnapshot();
  policy.tick(Date.now());
  renderPolicy(Date.now());
  checkWellnessReminders(Date.now());
}

async function exportLocalBackup() {
  const backup = store.createBackup();
  if (state.cueRecord?.blob) {
    backup.customCue = {
      name: state.cueRecord.name,
      dataUrl: await blobToDataUrl(state.cueRecord.blob)
    };
  }
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "wakecue-backup-" + new Date().toISOString().slice(0, 10) + ".json";
  anchor.click();
  URL.revokeObjectURL(url);
  showToast("本地备份已导出");
}

async function restoreLocalBackup(file) {
  const backup = JSON.parse(await file.text());
  const cueBlob = backup.customCue?.dataUrl ? dataUrlToBlob(backup.customCue.dataUrl) : null;
  store.restoreBackup(backup);
  if (cueBlob) {
    await saveCueBlob(cueBlob, backup.customCue.name || "备份提醒音频");
  } else {
    await audioStore.clearCue();
  }
  window.location.reload();
}

$$('[data-view-target]').forEach((button) => button.addEventListener("click", () => setView(button.dataset.viewTarget)));
$$('[data-mode-quick]').forEach((button) => button.addEventListener("click", () => setMode(button.dataset.modeQuick)));

$("#monitor-toggle").addEventListener("click", () => {
  const monitoring = !state.settings.monitoring;
  saveSettings({ monitoring });
  if (monitoring) {
    input.start();
    if (state.settings.cameraPresenceEnabled) applyCameraPresenceSetting(true);
    policy.respond("resume");
    state.sessionStartedAt = Date.now();
    showToast("清醒监控已恢复");
  } else {
    input.stop();
    applyCameraPresenceSetting(false);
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

$("#signal-toggle").addEventListener("click", () => {
  const panel = $("#signal-panel");
  panel.hidden = !panel.hidden;
  $("#signal-toggle").setAttribute("aria-expanded", String(!panel.hidden));
});

$("#start-vision-test").addEventListener("click", () => {
  if (visionLab.running) {
    const wasPresence = visionLab.mode === "presence";
    visionLab.stop("stopped");
    if (wasPresence) saveSettings({ cameraPresenceEnabled: false });
  } else {
    visionLab.start();
  }
});
$("#camera-presence-enabled").addEventListener("change", (event) => {
  const enabled = event.currentTarget.checked;
  saveSettings({ cameraPresenceEnabled: enabled });
  applyCameraPresenceSetting(enabled);
  showToast(enabled ? "摄像头在席判断已开启" : "摄像头在席判断已关闭");
});

$("#detect-ollama").addEventListener("click", () => detectOllama());
$("#ollama-settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  testOllamaPrompt().catch((error) => {
    state.ollamaConnection = "error";
    state.ollamaMessage = error?.message || "本地模型测试失败";
    renderIntegrationSettings();
  });
});

$("#export-task-file").addEventListener("click", () => {
  downloadJson(createTaskConnectorDocument(state.tasks), `wakecue-tasks-${new Date().toISOString().slice(0, 10)}.json`);
  state.connectorMessage = `已导出 ${state.tasks.length} 项任务。`;
  renderIntegrationSettings();
});
$("#import-task-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    importConnectorDocument(JSON.parse(await file.text()));
    showToast("任务文件导入完成");
  } catch (error) {
    state.connectorMessage = error?.message || "任务文件导入失败";
    renderIntegrationSettings();
  }
  event.target.value = "";
});
$("#preview-todoist").addEventListener("click", async () => {
  const button = $("#preview-todoist");
  button.disabled = true;
  state.todoistDocument = null;
  state.connectorMessage = "正在读取 Todoist 项目与任务…";
  renderIntegrationSettings();
  try {
    state.todoistDocument = await todoistClient.createConnectorDocument($("#todoist-token").value);
    const projectCount = state.todoistDocument.projects.length;
    const taskCount = state.todoistDocument.projects.reduce((total, project) => total + project.tasks.length, 0);
    state.connectorMessage = `已读取 ${projectCount} 个项目、${taskCount} 项任务，确认后再导入。`;
  } catch (error) {
    state.connectorMessage = error?.message || "Todoist 连接失败";
  } finally {
    button.disabled = false;
    renderIntegrationSettings();
  }
});
$("#import-todoist").addEventListener("click", () => {
  if (!state.todoistDocument) return;
  importConnectorDocument(state.todoistDocument);
  state.todoistDocument = null;
  $("#todoist-token").value = "";
  renderIntegrationSettings();
  showToast("Todoist 任务已导入");
});

$$('[data-response]').forEach((button) => button.addEventListener("click", () => handleResponse(button.dataset.response)));
$("#resume-monitoring").addEventListener("click", () => { policy.respond("resume"); renderPolicy(); showToast("已恢复清醒监控"); });
$("#preview-sound").addEventListener("click", () => playCue(true));
$("#preview-lines").addEventListener("click", () => {
  try {
    const lines = cueLines($("#cue-lines").value);
    playCue(true, "", { cueLines: lines.join("\n"), nickname: $("#nickname-input").value });
  } catch (error) {
    showToast(error.message);
  }
});
$("#cue-audio").addEventListener("play", () => {
  state.cueDiagnostic = "正在播放当前保存的提醒音。";
  renderVoiceCue();
});
$("#cue-audio").addEventListener("ended", () => {
  state.cueDiagnostic = "播放完成。";
  renderVoiceCue();
});
$("#cue-audio").addEventListener("error", () => {
  if (!state.cueUrl) return;
  state.cueDiagnostic = "应用无法解码这段音频，请换一种音频格式。";
  renderVoiceCue();
});
$("#import-cue").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    await saveCueBlob(file, file.name);
    showToast("点名短音已保存在本机");
  } catch (error) {
    showToast(error.message || "短音导入失败");
  }
  event.target.value = "";
});
$("#delete-cue").addEventListener("click", async () => {
  await audioStore.clearCue();
  setCueRecord(null);
  state.cueDiagnostic = "";
  renderVoiceCue();
  showToast("已恢复点名短句");
});

$("#task-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const project = resolveProjectName($("#task-project").value, listProjectNames(state.tasks));
  const title = $("#task-title").value.trim();
  const nextAction = $("#task-next-action").value.trim();
  if (!title) return;
  const task = { id: crypto.randomUUID(), project, title, nextAction, completed: false, current: !currentTask(), createdAt: Date.now() };
  saveTasks([task, ...state.tasks]);
  event.currentTarget.reset();
  showToast(task.current ? "已设为当前任务" : "任务已添加");
});

$("#task-project-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const dialog = $("#task-project-dialog");
  const taskId = dialog.dataset.taskId;
  const project = resolveProjectName($("#edit-task-project").value, listProjectNames(state.tasks));
  if (!state.tasks.some((task) => task.id === taskId)) {
    dialog.close();
    return;
  }
  saveTasks(state.tasks.map((task) => task.id === taskId ? { ...task, project } : task));
  dialog.close();
  showToast("任务已移至“" + project + "”");
});
$("#edit-task-project").addEventListener("input", (event) => renderProjectSuggestions(event.currentTarget.value));
$("#task-project-cancel").addEventListener("click", () => $("#task-project-dialog").close());

$("#sound-enabled").addEventListener("change", () => {
  $("#read-question").disabled = !$("#sound-enabled").checked;
});
$("#profile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  let lines;
  try { lines = cueLines($("#cue-lines").value); }
  catch (error) { return showToast(error.message); }
  stopCue();
  saveSettings({
    nickname: $("#nickname-input").value.trim(),
    role: $("#role-select").value,
    cueLines: lines.join("\n"),
    readQuestion: $("#read-question").checked,
    soundEnabled: $("#sound-enabled").checked
  });
  state.cueDiagnostic = "";
  state.lastDefaultCueIndex = -1;
  renderVoiceCue();
  showToast("提醒角色已保存");
});

$("#alert-settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  saveSettings({
    nudgeTimeoutSeconds: Number($("#nudge-timeout").value),
    noResponseAction: $("#no-response-action").value,
    awayTimeoutMinutes: normalizeAwayTimeoutMinutes($("#away-timeout").value)
  });
  showToast("提醒节奏已保存");
});

$("#wellness-settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  saveSettings({
    sedentaryReminderEnabled: $("#sedentary-reminder-enabled").checked,
    sedentaryIntervalMinutes: Number($("#sedentary-interval").value),
    waterReminderEnabled: $("#water-reminder-enabled").checked,
    waterIntervalMinutes: Number($("#water-interval").value)
  });
  resetWellnessSchedule();
  showToast("生活提醒已保存");
});
$("#desktop-runtime-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const autostartEnabled = $("#autostart-enabled").checked;
  const next = {
    overlayEnabled: $("#overlay-enabled").checked,
    autostartEnabled,
    closeBehavior: $("#close-behavior").value
  };
  try {
    if (isDesktopRuntime()) {
      await desktopInvoke("set_autostart", { enabled: autostartEnabled });
      if (state.desktopInfo) state.desktopInfo.autostartEnabled = autostartEnabled;
    }
    saveSettings(next);
    await applyDesktopRuntimeSettings();
    showToast("桌面运行方式已保存");
  } catch (error) {
    showToast(error?.message || "桌面运行方式保存失败");
  }
});
$("#test-overlay").addEventListener("click", () => {
  if (!isDesktopRuntime()) return showToast("请在安装版中测试悬浮窗");
  desktopInvoke("set_overlay_visible", { visible: true })
    .then(() => updateDesktopOverlay())
    .catch(() => showToast("悬浮窗打开失败"));
});
$("#open-program-path").addEventListener("click", () => desktopInvoke("open_runtime_path", { kind: "program" }).catch(() => showToast("程序目录打开失败")));
$("#open-data-path").addEventListener("click", () => desktopInvoke("open_runtime_path", { kind: "data" }).catch(() => showToast("数据目录打开失败")));
$("#launch-uninstaller").addEventListener("click", () => {
  if (!window.confirm("启动卸载程序并退出醒点？")) return;
  desktopInvoke("launch_uninstaller").catch((error) => showToast(error?.message || "卸载程序启动失败"));
});
$("#close-dialog-cancel").addEventListener("click", () => $("#close-app-dialog").close());
$("#close-to-tray").addEventListener("click", () => {
  $("#close-app-dialog").close();
  desktopInvoke("hide_main").catch(() => showToast("最小化到托盘失败"));
});
$("#close-and-exit").addEventListener("click", () => desktopInvoke("exit_app"));
$("#test-wellness-reminder").addEventListener("click", () => {
  showWellnessReminder($("#sedentary-reminder-enabled").checked ? "sedentary" : "water");
});
$("#ack-wellness-reminder").addEventListener("click", () => acknowledgeWellnessReminder());

$("#wake-answer").addEventListener("input", () => {
  stopCue();
  state.modelPromptRequest++;
  if ($("#question-source").textContent.includes("正在获取")) $("#question-source").textContent = "本地模板";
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

$("#export-local-data").addEventListener("click", () => exportLocalBackup().catch(() => showToast("备份导出失败")));
$("#import-local-data").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!window.confirm("使用备份覆盖当前本地设置、项目和提醒音频？")) return;
  try {
    await restoreLocalBackup(file);
  } catch {
    showToast("备份文件无效或已损坏");
  }
  event.target.value = "";
});

$("#clear-local-data").addEventListener("click", async () => {
  if (!window.confirm("清空称呼、设置、任务和提醒音频，并重新开始基线校准？")) return;
  store.clear();
  await audioStore.clearCue();
  window.location.reload();
});

input.subscribe((event) => features.add(event));
if (state.settings.monitoring) input.start();
else policy.respond("pause");

$("#ollama-endpoint").value = state.settings.ollamaEndpoint;
$("#ollama-model").value = state.settings.ollamaModel;
$("#ollama-settings-form").addEventListener("input", () => { connectionAttempt++; });
selectProvider(state.settings.promptProvider === "ollama" ? "ollama" : "template");
renderSettings();
renderTasks();
renderRhythm();
renderStatus();
renderPolicy();
updateClock();
renderVoiceCue();
resetWellnessSchedule();
audioStore.loadCue().then(setCueRecord).catch(() => showToast("提醒音频读取失败"));
if (state.settings.promptProvider === "ollama") setTimeout(() => detectOllama({ silent: true }), 0);
initializeDesktopRuntime();
if (state.settings.monitoring && state.settings.cameraPresenceEnabled) setTimeout(() => applyCameraPresenceSetting(true), 0);

setInterval(updateClock, 1_000);
setInterval(evaluateWindow, 5_000);
