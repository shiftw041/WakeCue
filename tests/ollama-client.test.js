import test from "node:test";
import assert from "node:assert/strict";
import { OllamaClient, normalizeOllamaEndpoint } from "../src/adapters/ollama-client.js";

test("Ollama client only accepts loopback endpoints", () => {
  assert.equal(normalizeOllamaEndpoint("http://localhost:11434/"), "http://localhost:11434");
  assert.throws(() => normalizeOllamaEndpoint("https://models.example.com"), /只连接本机/);
});

test("Ollama client lists locally installed models", async () => {
  const client = new OllamaClient({ fetcher: async () => new Response(JSON.stringify({
    models: [{ name: "qwen3:0.6b", size: 523_000_000, details: { parameter_size: "752M", quantization_level: "Q4_K_M" } }]
  }), { status: 200 }) });
  const [model] = await client.listModels("http://127.0.0.1:11434");
  assert.equal(model.name, "qwen3:0.6b");
  assert.equal(model.quantization, "Q4_K_M");
});

test("Ollama client requests a short structured wake prompt", async () => {
  let requestBody;
  const client = new OllamaClient({ fetcher: async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({
      model: "qwen3:0.6b",
      total_duration: 420_000_000,
      message: { content: JSON.stringify({ cue: "回到接口测试。", question: "先补哪一个 401 断言？" }) }
    }), { status: 200 });
  } });
  const result = await client.generateWakePrompt({
    endpoint: "http://127.0.0.1:11434",
    model: "qwen3:0.6b",
    role: "直接同伴",
    task: { title: "接口测试", nextAction: "补充 401 返回断言" }
  });
  assert.equal(requestBody.stream, false);
  assert.equal(requestBody.think, false);
  assert.equal(requestBody.format.type, "object");
  assert.equal(result.question, "先补哪一个 401 断言？");
  assert.equal(result.durationMs, 420);
  assert.equal(result.usedFallback, false);
});

test("Ollama client replaces statements and repeated task text with a reliable question", async () => {
  const client = new OllamaClient({ fetcher: async () => new Response(JSON.stringify({
    model: "qwen3.5:0.8b",
    message: { content: JSON.stringify({ cue: "继续测试。", question: "补充 401 返回断言" }) }
  }), { status: 200 }) });
  const result = await client.generateWakePrompt({
    endpoint: "http://127.0.0.1:11434",
    model: "qwen3.5:0.8b",
    task: { title: "接口测试", nextAction: "补充 401 返回断言" }
  });
  assert.equal(result.question, "接下来两分钟，你准备先完成“补充 401 返回断言”里的哪一步？");
  assert.equal(result.usedFallback, true);
});

test("Ollama client reports a missing model clearly", async () => {
  const client = new OllamaClient({ fetcher: async () => new Response("not found", { status: 404 }) });
  await assert.rejects(() => client.generateWakePrompt({ endpoint: "http://localhost:11434", model: "missing" }), /尚未安装/);
});
