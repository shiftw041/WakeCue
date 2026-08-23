# WakeCue Alpha 架构

## 边界

Alpha 把产品核心与桌面运行时分开：界面和策略可在浏览器中验证，输入采样、音频、模型与存储通过适配器接入。后续增加 Tauri 时不重写检测和提醒逻辑。

```text
InputAdapter ──> FeatureWindow ──> AlertnessEstimator
                                        │
ContextAdapter ─────────────────────────┤
                                        ▼
                               InterventionPolicy
                                        │
                    ┌───────────────────┼───────────────────┐
                    ▼                   ▼                   ▼
               Product UI         SpeechAdapter       PromptProvider
                    │                                       │
                    └──────────────── StorageAdapter ───────┘
```

## 模块职责

- `src/core/`：事件契约、特征聚合、风险估计和提醒状态机，不访问 DOM。
- `src/adapters/`：浏览器前台输入、LocalStorage 聚合基线、IndexedDB 点名录音和后续系统能力。
- `src/plugins/`：模型、语音、任务来源等扩展注册表。
- `src/index.html`、`src/styles.css` 与 `src/app.js`：产品页面和提醒交互。
- `tests/`：检测、策略、隐私与持久化行为。

## 插件契约

插件清单只声明能力，核心按能力查找提供方：

```js
{
  id: "org.wakecue.template-prompts",
  version: "1.0.0",
  capabilities: ["prompt-provider"],
  activate(context) { /* register provider */ }
}
```

当前支持的能力槽位：

- `input-adapter`
- `prompt-provider`
- `speech-provider`
- `task-source`
- `intervention-channel`

插件不能直接读取原始事件队列。需要行为信息时只能订阅版本化聚合特征。

## 桌面接入点

Windows 桌面阶段新增 `input-adapter`，通过 Raw Input 产生与浏览器适配器相同的事件结构；设置、策略和 UI 保持不变。系统托盘、自启动、音频输出设备与密钥保险库由桌面运行时提供。
