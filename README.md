# 醒点 WakeCue

醒点是一个本地优先的开源桌面清醒度助手。它从键盘与鼠标的节奏变化中识别“可能正在掉线”的时刻，先用私密小提示确认，再通过当前任务帮助用户重新投入工作。

当前仓库提供可运行的 Alpha：模式切换、键鼠元数据采样、分级提醒、可配置响应窗口与离座时长、项目待办与分类调整、任务复位、本地点名录音与回读校验、配置备份、生活提醒、本地 Ollama 任务提问、任务文件与 Todoist 导入，以及显式开启的 30 秒本地眨眼聚合算力实验。系统级 Windows Raw Input 采样器和桌面安装包将在交互验证后接入。

## 运行

要求 Node.js 22 或更高版本。项目依赖安装在仓库内；Ollama 与模型位置由用户独立配置，不写入仓库。

```powershell
npm install
npm run dev
```

浏览器打开 `http://127.0.0.1:4173`。

## 本地模型（可选）

醒点支持 Ollama 本机接口，默认推荐 `qwen3.5:0.8b`。模型不可用、超时或输出未通过问题质量校验时，提醒会继续使用内置任务模板。

```powershell
# 可将模型放到空间充足的磁盘；路径按本机情况调整
$env:OLLAMA_MODELS = "E:\AIModels\Ollama"
ollama serve
ollama pull qwen3.5:0.8b
```

在“扩展 → Ollama 任务提问”中检测 `http://127.0.0.1:11434`，选择模型并执行测试。Ollama 安装与模型目录说明见[官方 Windows 文档](https://docs.ollama.com/windows)和[官方 FAQ](https://docs.ollama.com/faq)。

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

桌面 WebView 通过 Rust 网络桥访问本机 Ollama 和 Todoist。桥接白名单只允许 Ollama 的模型列表、对话接口和 Todoist API v1，不提供任意网络代理。桌面 Alpha 仍使用窗口内键鼠采样；跨应用 Raw Input 采样属于下一阶段。

## 隐私边界

- 不保存按键字符、扫描码序列、剪贴板、屏幕、窗口标题、摄像头画面或绝对鼠标轨迹。
- 浏览器 Alpha 只监听醒点页面获得焦点时的事件类型、时间与相对鼠标位移。
- 原始事件只进入内存窗口；持久化内容仅包括设置、任务和最多 120 个聚合基线窗口。
- 模型不是提醒关键路径；本地模型连接失败或输出不合格时自动使用任务模板。
- 桌面网络桥只允许产品已声明的 Ollama 与 Todoist 接口。
- 设置、项目待办与个人节奏基线保存在 LocalStorage，点名录音保存在 IndexedDB；用户可导出完整本地备份。
- 视觉实验只在用户点击后运行 30 秒，以每秒 3 次提取人脸存在和左右眼闭合系数；它不参与正式提醒判断。

## 开源许可

Apache License 2.0。第三方模型、声音权重和用户录音遵循各自许可与授权。
