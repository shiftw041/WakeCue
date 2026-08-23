function clean(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 80);
}

export const templatePromptsPlugin = Object.freeze({
  id: "org.wakecue.template-prompts",
  name: "本地任务提问",
  version: "1.0.0",
  capabilities: ["prompt-provider"],
  activate(context) {
    context.registerProvider("prompt-provider", {
      generate({ nickname, task }) {
        const address = clean(nickname) || "醒醒神";
        const title = clean(task?.title);
        return Object.freeze({
          address,
          cue: title ? `回到「${title}」。` : "回到手头这件事。",
          question: title ? "接下来两分钟，你准备先完成其中哪一步？" : "接下来两分钟，你准备先完成哪一个具体动作？",
          fallbackAction: "写下一个两分钟内能完成的动作"
        });
      }
    });
  }
});
