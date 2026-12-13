import test from "node:test";
import assert from "node:assert/strict";
import { chatConfig, chatPrompt, EXAMPLE_TASK } from "../src/plugins/chat-prompts.js";
import { pickQuestion } from "../src/core/question.js";
import { chooseDefaultVoiceCue, cueLines, validateCueMetadata } from "../src/core/audio.js";
import { LocalStore } from "../src/adapters/local-store.js";
import { InterventionPolicy, PolicyState } from "../src/core/policy.js";
import { templatePromptsPlugin } from "../src/plugins/template-prompts.js";
import { PluginRegistry } from "../src/plugins/registry.js";

test("custom local cues expand a nickname, ignore duplicates and rotate", () => {
  const settings = { nickname: "阿星", cueLines: "{称呼}，在吗？\n  先抬头。\n先抬头。\n" };
  const first = chooseDefaultVoiceCue(() => 0, -1, settings);
  assert.equal(first.cue.text, "阿星，在吗？");
  assert.equal(chooseDefaultVoiceCue(() => 0, first.index, settings).cue.text, "先抬头。");
  assert.equal(cueLines(settings.cueLines).length, 2);
  assert.throws(() => cueLines("字".repeat(37)));
  assert.throws(() => cueLines(Array.from({length: 13}, (_, i) => String(i)).join("\n")));
  assert.throws(() => validateCueMetadata({type:"audio/wav",size:50,duration:10.01}));
});

test("offline template uses the next step and has no provider dependency", async () => {
  const registry = new PluginRegistry();
  registry.install(templatePromptsPlugin);
  assert.match(registry.getProvider("prompt-provider").generate({task:EXAMPLE_TASK}).question, /本周三项进展/);
  assert.equal(await pickQuestion(null), null);
});

test("local settings and backups retain voice preferences but no API session", () => {
  const map = new Map();
  const store = new LocalStore({getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)});
  store.saveSettings({cueLines:"阿星",readQuestion:true,apiKey:"test-only",promptProvider:"cloud"});
  const backup = store.createBackup();
  assert.equal(backup.settings.promptProvider,"template");
  assert.ok(!JSON.stringify(backup).includes("test-only"));
  store.restoreBackup(backup);
  assert.equal(store.loadSettings().cueLines,"阿星");
  assert.equal(store.loadSettings().readQuestion,true);
  backup.settings.cueLines = "字".repeat(37);
  assert.throws(() => store.restoreBackup(backup));
  assert.equal(store.loadSettings().cueLines,"阿星");
});

test("cloud requires a key and sends only role and active task fields", async () => {
  assert.throws(() => chatConfig({cloud:true,key:" ",model:"demo"}));
  const config = chatConfig({cloud:true,key:"test-only",model:"demo"});
  const result = await chatPrompt(async (cmd, args) => {
    assert.equal(cmd,"chat_question");
    assert.deepEqual(Object.keys(args).sort(),["key","model","next","role","title","url"]);
    assert.equal(args.url,"https://api.deepseek.com/chat/completions");
    assert.equal(args.next,EXAMPLE_TASK.nextAction);
    return "先写哪项进展？";
  },config,{task:{...EXAMPLE_TASK,id:"1",project:"private"},nickname:"private",role:"直接同伴"});
  assert.equal(result.question,"先写哪项进展？");
});

test("loopback supports keyless servers and filters invalid or shifted questions", async () => {
  const config = chatConfig({cloud:false,port:11434,key:"",model:"demo"});
  assert.equal(config.url,"http://127.0.0.1:11434/v1/chat/completions");
  for (const text of ["下周准备做什么？","写周报？","继续写。","A question?", "请写。\n你在吗？"]) {
    await assert.rejects(chatPrompt(async()=>text,config,{task:EXAMPLE_TASK}));
  }
});

test("timeouts, service errors and bad responses preserve the template", async () => {
  assert.equal(await pickQuestion(()=>new Promise(()=>{}),5),null);
  assert.equal(await pickQuestion(()=>Promise.reject(new Error("offline"))),null);
  assert.equal(await pickQuestion(()=>({usedFallback:true,question:"重复？"})),null);
  assert.equal(await pickQuestion(()=>({question:"准备先做哪一项？"})),"准备先做哪一项？");
});

test("manual checks never consume the automatic hourly budget", () => {
  const policy = new InterventionPolicy({consecutiveWindows:1,maximumAlertsPerHour:1});
  policy.trigger("manual",100);
  policy.respond("resume",200);
  assert.equal(policy.observe({risk:1,confidence:1},300).state, PolicyState.NUDGE);
  assert.equal(policy.alertHistory.length,1);
});
