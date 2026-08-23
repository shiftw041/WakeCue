import test from "node:test";
import assert from "node:assert/strict";
import { PluginRegistry } from "../src/plugins/registry.js";
import { templatePromptsPlugin } from "../src/plugins/template-prompts.js";
import { createOllamaPromptsPlugin } from "../src/plugins/ollama-prompts.js";

test("plugin registry exposes providers by capability", () => {
  const registry = new PluginRegistry();
  registry.install(templatePromptsPlugin);
  const provider = registry.getProvider("prompt-provider");
  const prompt = provider.generate({ nickname: "小林", task: { title: "完成登录接口异常测试" } });
  assert.equal(prompt.address, "小林");
  assert.equal(prompt.cue, "回到「完成登录接口异常测试」。");
  assert.equal(prompt.question, "接下来两分钟，你准备先完成其中哪一步？");
});

test("plugin registry rejects duplicate plugin installation", () => {
  const registry = new PluginRegistry();
  registry.install(templatePromptsPlugin);
  assert.throws(() => registry.install(templatePromptsPlugin), /already installed/);
});

test("plugin registry can select the asynchronous Ollama prompt provider", async () => {
  const registry = new PluginRegistry();
  registry.install(templatePromptsPlugin);
  registry.install(createOllamaPromptsPlugin({
    client: { generateWakePrompt: async ({ model }) => ({ cue: "回来。", question: model }) },
    getConfig: () => ({ model: "qwen3:0.6b" })
  }));
  const provider = registry.getProvider("prompt-provider", "org.wakecue.ollama-prompts");
  const result = await provider.generate({ task: { title: "测试" } });
  assert.equal(result.question, "qwen3:0.6b");
});
