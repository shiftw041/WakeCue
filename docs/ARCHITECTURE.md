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
- `src/adapters/`：浏览器输入、Windows 聚合输入、本地存储、IndexedDB 提醒音频、Ollama 与 Todoist 等外部边界。
- `src/plugins/`：模型、语音、任务来源等扩展注册表。
- `src/index.html`、`src/styles.css` 与 `src/app.js`：产品页面和提醒交互。
- `tests/`：检测、策略、隐私与持久化行为。

## 本地模型边界

`OllamaClient` 只接受回环地址，使用 `/api/tags` 检测模型，通过 `/api/chat` 请求带 JSON Schema 的短提示。生成结果必须包含点名提示与疑问句；陈述句、照抄任务或重复内容会触发基于当前任务的确定性问题。模型调用不阻塞轻提醒首次显示。

## 语音与可选提问

点名只读取本机音频或短句。桌面版通过 Windows SpeechSynthesizer 生成内存中的 WAV，浏览器预览只选择标记为 localService 的中文音色。用户响应后终止播放，过期合成结果直接丢弃。

任务复位先展示模板。存在当前任务且已启用模型时，最多等待 2.5 秒更新问题。用户输入、关闭提醒或开始下一次复位后，旧问题失效。朗读问题需要单独开启。

兼容接口通过独立的 `chat_question` 命令发送短问题请求，仅允许本机 `/v1/chat/completions` 和 DeepSeek 官方对话地址。禁用重定向，密钥与连接授权只保留在当前会话。详细协议见 [Ollama](https://docs.ollama.com/api/openai-compatibility) 和 [DeepSeek](https://api-docs.deepseek.com/zh-cn/)。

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

`src-tauri/` 提供 Windows WebView2 主窗口、悬浮窗、系统托盘、开机自启动、安装路径查询、Raw Input 聚合线程和受限 HTTP 命令。前端的 `desktop-fetch` 适配器在 Tauri 中调用 Rust 网络桥，在浏览器中继续使用标准 Fetch。

Raw Input 线程不向产品层暴露虚拟键码、扫描码、字符、绝对鼠标位置或窗口信息，只提供原子聚合计数与系统空闲时长。悬浮窗通过版本化状态载荷显示风险、当前任务和待办；提醒响应回传同一策略状态机。
