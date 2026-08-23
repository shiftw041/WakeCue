export function createOllamaPromptsPlugin({ client, getConfig }) {
  if (!client || typeof getConfig !== "function") throw new TypeError("Ollama prompt plugin requires a client and config");
  return Object.freeze({
    id: "org.wakecue.ollama-prompts",
    name: "Ollama 本地提问",
    version: "1.0.0",
    capabilities: ["prompt-provider"],
    activate(context) {
      context.registerProvider("prompt-provider", {
        async generate(input) {
          return client.generateWakePrompt({ ...getConfig(), ...input });
        }
      });
    }
  });
}
