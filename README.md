# 醒点 WakeCue

醒点是一个本地优先的开源桌面清醒度助手。它从键盘与鼠标的节奏变化中识别“可能正在掉线”的时刻，先用私密小提示确认，再通过当前任务帮助用户重新投入工作。

当前仓库提供可安装的 Windows Alpha：跨窗口键鼠聚合采样、吸边风险悬浮窗、分级提醒、系统托盘、开机自启动、项目待办与分类调整、本地提醒音频、配置备份、生活提醒、本地 Ollama 任务提问、任务文件与 Todoist 导入，以及可选的本地摄像头在席判断。

## 运行

要求 Node.js 22 或更高版本。项目依赖安装在仓库内；Ollama 与模型位置由用户独立配置，不写入仓库。

```powershell
npm install
npm run dev
```

浏览器打开 `http://127.0.0.1:4173`。

## 点名与任务提问

在「声音与角色」设置昵称和点名短句，每行一句，保存后可试听。例如「{称呼}，准备好继续了吗？」。导入的音频优先播放，移除后恢复短句。未设置短句时从八组内置语句中随机选择。Windows 中文语音包缺失时改用双音。

初次使用默认选择本地模板。轻提醒超时且策略为「打开任务复位」时，醒点显示当前任务和上次记录的下一步。勾选「朗读任务问题」后会通过系统输出设备朗读，公共场所建议使用耳机。

「扩展 → 提问方式」提供四种选择。

| 来源 | 配置 | 有效期 |
| --- | --- | --- |
| 本地模板 | 无需网络或模型 | 持续有效 |
| 本机 Ollama | 检测模型，再测试并启用 | 保留地址与模型 |
| 本机兼容 API | Windows 版，填写本机端口和模型名，密钥按需填写 | 本次运行 |
| DeepSeek 云端 API | Windows 版，填写密钥并确认允许发送当前任务 | 本次运行 |

API 测试使用虚构的周报任务。启用 DeepSeek 后，任务复位会发送角色、当前任务标题和下一步，可能产生费用。兼容 API 密钥与启用状态均不进入备份，退出或断开后恢复模板。本机服务的下游数据处理由所选服务决定。

## 本地模型（可选）

醒点支持 Ollama 本机接口，默认推荐 `qwen3.5:0.8b`。模型不可用、超时或输出未通过问题质量校验时，提醒会继续使用内置任务模板。

```powershell
# 可将模型放到空间充足的磁盘；路径按本机情况调整
$env:OLLAMA_MODELS = "E:\AIModels\Ollama"
ollama serve
ollama pull qwen3.5:0.8b
```

在「扩展 → 提问方式」选本机 Ollama，检测 `http://127.0.0.1:11434` 后选择模型并测试。Ollama 安装与模型目录说明见[官方 Windows 文档](https://docs.ollama.com/windows)和[官方 FAQ](https://docs.ollama.com/faq)。

## 任务连接器

- 本地任务文件：离线导出或导入版本化 JSON，示例见 `examples/task-connector.sample.json`。
- Todoist：使用统一 API v1 读取项目与未完成任务，先预览数量再导入；凭据只存在于当前页面内存，不进入设置或备份。
- 重复规则：同一来源按外部任务 ID 更新；其他任务按“项目 + 标题”跳过重复项；已有分类按规范化名称复用。

## 验证

```powershell
npm run check
```

该命令依次检查源文件约束、运行核心测试并生成 `dist/` 静态构建。

## Windows 桌面版

桌面壳使用 Tauri 2 和系统 WebView2。Windows 构建需要 Rust MSVC 工具链、Microsoft C++ Build Tools 和 WebView2 Runtime。

```powershell
# 启动桌面开发版
npm run desktop:dev

# 生成 Release 主程序与 NSIS 安装程序
npm run desktop:build
```

构建产物位于：

- `src-tauri/target/release/wakecue.exe`
- `src-tauri/target/release/bundle/nsis/WakeCue_<version>_x64-setup.exe`

Windows Raw Input 在独立消息线程中持续收集聚合计数，主窗口隐藏或其他应用处于前台时仍可采样。

Release 验收步骤见 [`docs/DESKTOP_TESTING.md`](docs/DESKTOP_TESTING.md)。

## 隐私边界

- 不保存按键字符、扫描码序列、剪贴板、屏幕、窗口标题、摄像头画面或绝对鼠标轨迹。
- 浏览器预览只监听醒点页面获得焦点时的事件；Windows 桌面版只向前端提供每秒聚合的按键次数、点击、滚轮、相对移动量和系统空闲时长。
- 原始事件只进入内存窗口；持久化内容仅包括设置、任务和最多 120 个聚合基线窗口。
- 模型不是提醒关键路径；本地模型连接失败或输出不合格时自动使用任务模板。
- 桌面网络桥仅访问本机 Ollama、Todoist API v1、本机兼容对话路径和指定的 DeepSeek 对话接口。
- 设置、项目待办与个人节奏基线保存在应用本地数据目录，导入的提醒音频保存在 IndexedDB；用户可导出完整本地备份。
- 摄像头默认关闭。启用后以每秒 1 次判断屏幕前是否有人，不保存、上传或写盘任何画面；30 秒测试模式额外显示眨眼和本机耗时指标。

## 开源许可

Apache License 2.0。第三方模型、声音权重和用户音频遵循各自许可与授权。
