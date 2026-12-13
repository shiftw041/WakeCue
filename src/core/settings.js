export const MODES = Object.freeze({
  adaptive: {
    id: "adaptive",
    name: "智能监控",
    short: "根据键鼠节奏决定提醒时机",
    accent: "mint"
  },
  reading: {
    id: "reading",
    name: "阅读模式",
    short: "暂停低输入判断，避免阅读时误报",
    accent: "blue"
  },
  focus: {
    id: "focus",
    name: "深度工作",
    short: "减少打扰，只在持续异常时提醒",
    accent: "violet"
  },
  quiet: {
    id: "quiet",
    name: "免打扰",
    short: "暂停主动提醒，保留本地统计",
    accent: "amber"
  }
});

export const defaultSettings = Object.freeze({
  nickname: "",
  mode: "adaptive",
  monitoring: true,
  soundEnabled: true,
  cueLines: "",
  readQuestion: false,
  nudgeTimeoutSeconds: 5,
  noResponseAction: "escalate",
  awayTimeoutMinutes: 5,
  sedentaryReminderEnabled: false,
  sedentaryIntervalMinutes: 60,
  waterReminderEnabled: false,
  waterIntervalMinutes: 45,
  overlayEnabled: true,
  autostartEnabled: false,
  closeBehavior: "ask",
  cameraPresenceEnabled: false,
  role: "清醒教练",
  promptProvider: "template",
  ollamaEndpoint: "http://127.0.0.1:11434",
  ollamaModel: "qwen3.5:0.8b"
});
