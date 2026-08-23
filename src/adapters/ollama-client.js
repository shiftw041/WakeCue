const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function cleanText(value, maximumLength) {
  return String(value || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim().replace(/\s+/g, " ").slice(0, maximumLength);
}

function comparableText(value) {
  return cleanText(value, 160).normalize("NFKC").toLocaleLowerCase("zh-CN").replace(/[\s，。！？、,.!?：:；;“”'\"（）()]/g, "");
}

function fallbackQuestion(taskTitle, nextAction) {
  if (nextAction && nextAction !== "尚未填写") return `接下来两分钟，你准备先完成“${cleanText(nextAction, 48)}”里的哪一步？`;
  return `现在回到“${cleanText(taskTitle, 48)}”，你准备先做哪一步？`;
}

function validateGeneratedPrompt(content, taskTitle, nextAction) {
  const cue = cleanText(content?.cue, 48);
  const rawQuestion = cleanText(content?.question, 110);
  const question = /[？?]$/.test(rawQuestion) ? rawQuestion.replace(/\?$/, "？") : "";
  const repeated = comparableText(cue) === comparableText(rawQuestion)
    || comparableText(rawQuestion) === comparableText(taskTitle)
    || comparableText(rawQuestion) === comparableText(nextAction);
  return {
    cue: cue || "回到当前任务。",
    question: !question || repeated ? fallbackQuestion(taskTitle, nextAction) : question,
    usedFallback: !question || repeated || !cue
  };
}

export function normalizeOllamaEndpoint(value = "http://127.0.0.1:11434") {
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    throw new TypeError("Ollama 地址无效");
  }
  if (!["http:", "https:"].includes(url.protocol) || !LOCAL_HOSTS.has(url.hostname)) {
    throw new TypeError("浏览器版只连接本机 Ollama");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

async function withTimeout(fetcher, url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Ollama 响应超时");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export class OllamaClient {
  constructor({ fetcher = fetch, timeoutMs = 45_000 } = {}) {
    this.fetcher = fetcher;
    this.timeoutMs = timeoutMs;
  }

  async listModels(endpoint) {
    const baseUrl = normalizeOllamaEndpoint(endpoint);
    const response = await withTimeout(this.fetcher, `${baseUrl}/api/tags`, { headers: { Accept: "application/json" } }, this.timeoutMs);
    if (!response.ok) throw new Error(`Ollama 连接失败（${response.status}）`);
    const payload = await response.json();
    if (!Array.isArray(payload.models)) throw new TypeError("Ollama 返回了无效的模型列表");
    return payload.models.map((item) => ({
      name: cleanText(item.name || item.model, 120),
      size: Number(item.size) || 0,
      parameterSize: cleanText(item.details?.parameter_size, 30),
      quantization: cleanText(item.details?.quantization_level, 30)
    })).filter((item) => item.name);
  }

  async generateWakePrompt({ endpoint, model, nickname, role, task }) {
    const baseUrl = normalizeOllamaEndpoint(endpoint);
    const modelName = cleanText(model, 120);
    if (!modelName) throw new TypeError("请选择本地模型");
    const taskTitle = cleanText(task?.title, 80) || "当前工作";
    const nextAction = cleanText(task?.nextAction, 100) || "尚未填写";
    const response = await withTimeout(this.fetcher, `${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        model: modelName,
        stream: false,
        think: false,
        keep_alive: "2m",
        format: {
          type: "object",
          properties: {
            cue: { type: "string" },
            question: { type: "string" }
          },
          required: ["cue", "question"]
        },
        options: { temperature: 0.25, num_predict: 100 },
        messages: [
          {
            role: "system",
            content: `你是${cleanText(role, 30) || "清醒教练"}，正在点名一位走神的用户。只输出 JSON，不执行任务，不给建议或答案。cue 用称呼把用户拉回任务，不超过 24 字；question 必须是一个具体、简短的中文疑问句，以“？”结尾，询问用户接下来两分钟要完成的第一步，不超过 55 字。示例：称呼“小明”，任务“写周报”，下一步“完成本周成果摘要”时，输出 {"cue":"小明，回到周报上。","question":"成果摘要的第一句话准备写什么？"}。`
          },
          {
            role: "user",
            content: `称呼：${cleanText(nickname, 20) || "未设置"}\n任务：${taskTitle}\n下一步：${nextAction}`
          }
        ]
      })
    }, this.timeoutMs);
    if (!response.ok) {
      const message = response.status === 404 ? "本地模型尚未安装" : `本地模型生成失败（${response.status}）`;
      throw new Error(message);
    }
    const payload = await response.json();
    let content;
    try {
      content = JSON.parse(payload.message?.content || "{}");
    } catch {
      throw new TypeError("本地模型没有返回有效问题");
    }
    const generated = validateGeneratedPrompt(content, taskTitle, nextAction);
    return Object.freeze({
      cue: generated.cue,
      question: generated.question,
      model: cleanText(payload.model || modelName, 120),
      durationMs: Math.round((Number(payload.total_duration) || 0) / 1_000_000),
      usedFallback: generated.usedFallback
    });
  }
}
