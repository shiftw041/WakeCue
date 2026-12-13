export const CLOUD_URL = "https://api.deepseek.com/chat/completions";
export const EXAMPLE_TASK = Object.freeze({ title: "写周报", nextAction: "整理本周三项进展" });

export function chatConfig({ cloud, port, model, key }) {
  if (!model.trim()) throw new Error("请填写模型名称");
  if (cloud && !key.trim()) throw new Error("请填写 DeepSeek API 密钥");
  if (!cloud && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error("请填写本机端口");
  return Object.freeze({
    url: cloud ? CLOUD_URL : `http://127.0.0.1:${port}/v1/chat/completions`,
    model: model.trim(), key: key.trim()
  });
}

export async function chatPrompt(invoke, config, { role, task }) {
  const title = (task?.title || "当前工作").slice(0, 80);
  const next = (task?.nextAction || "").slice(0, 120);
  const reply = await invoke("chat_question", { ...config, role, title, next });
  const question = reply.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const dates = question.match(/昨天|明天|后天|上周|下周|上月|下月/g) || [];
  if (!/^[^？?\n]{3,55}[？?]$/u.test(question) || !/[\u4e00-\u9fff]/.test(question)
      || [title, next].includes(question.slice(0, -1))
      || dates.some(date => !title.includes(date) && !next.includes(date))) {
    throw new Error("模型未返回符合当前任务的简短中文问题");
  }
  return { question };
}

export function createChatPromptsPlugin(invoke, getConfig) {
  return {
    id: "org.wakecue.chat-prompts", name: "兼容 API", version: "1.0.0",
    capabilities: ["prompt-provider"],
    activate(context) {
      context.registerProvider("prompt-provider", {
        generate: input => chatPrompt(invoke, getConfig(), input)
      });
    }
  };
}
