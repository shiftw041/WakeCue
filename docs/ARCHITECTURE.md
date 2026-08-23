# WakeCue Alpha 架构

## 边界

Alpha 把产品核心与桌面运行时分开：界面和策略可在浏览器中验证，输入采样、音频、模型与存储通过适配器接入。Tauri 桌面壳复用同一套界面、检测和提醒逻辑。

```text
InputAdapter ──> FeatureWindow ──> AlertnessEstimator
                                        │
TaskConnector ──> TaskStore ────────────┤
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
- `src/adapters/`：浏览器前台输入、LocalStorage 聚合基线、IndexedDB 点名录音、Ollama 与 Todoist 等外部边界。
- `src/plugins/`：模型、语音、任务来源等扩展注册表。
- `src/index.html`、`src/styles.css` 与 `src/app.js`：产品页面和提醒交互。
- `tests/`：检测、策略、隐私与持久化行为。

## 本地模型边界

`OllamaClient` 只接受回环地址，使用 `/api/tags` 检测模型，通过 `/api/chat` 请求带 JSON Schema 的短提示。生成结果必须包含点名提示与疑问句；陈述句、照抄任务或重复内容会触发基于当前任务的确定性问题。模型调用不阻塞轻提醒首次显示。

## 任务连接器边界

`task-connector` 文档使用 `schemaVersion: 1`。导入流程先规范化项目名称，再按来源 ID 更新、按项目与标题去重。Todoist 适配器只负责把 API v1 分页结果映射到该文档；产品层负责预览、确认和写入本地任务仓。凭据不进入连接文档、设置或备份。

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

`src-tauri/` 提供 Windows WebView2 窗口、安装包配置和受限 HTTP 命令。前端的 `desktop-fetch` 适配器在 Tauri 中调用 Rust 网络桥，在浏览器中继续使用标准 Fetch。

桌面 Alpha 仍使用窗口内 `input-adapter`。下一阶段通过 Raw Input 产生与浏览器适配器相同的聚合安全事件结构；设置、策略和 UI 保持不变。系统托盘、自启动、音频输出设备与密钥保险库由桌面运行时逐步提供。
