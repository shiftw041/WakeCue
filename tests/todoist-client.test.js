import test from "node:test";
import assert from "node:assert/strict";
import { TodoistClient } from "../src/adapters/todoist-client.js";

test("Todoist connector follows pagination and maps projects to WakeCue tasks", async () => {
  const calls = [];
  const client = new TodoistClient({ fetcher: async (url, options) => {
    calls.push({ url, authorization: options.headers.Authorization });
    if (url.includes("/projects")) return new Response(JSON.stringify({ results: [{ id: "p1", name: "产品" }], next_cursor: null }), { status: 200 });
    if (!url.includes("cursor=next")) return new Response(JSON.stringify({ results: [{ id: "t1", project_id: "p1", content: "整理需求", description: "写验收标准" }], next_cursor: "next" }), { status: 200 });
    return new Response(JSON.stringify({ results: [{ id: "t2", project_id: "missing", content: "收件任务", description: "" }], next_cursor: null }), { status: 200 });
  } });
  const document = await client.createConnectorDocument("secret-token");
  assert.equal(calls.length, 3);
  assert.ok(calls.every((call) => call.authorization === "Bearer secret-token"));
  assert.deepEqual(document.projects.map((project) => project.name), ["产品", "Todoist 收件箱"]);
  assert.equal(document.projects[0].tasks[0].externalId, "t1");
});

test("Todoist connector does not accept an empty credential", async () => {
  const client = new TodoistClient({ fetcher: async () => new Response("[]") });
  await assert.rejects(() => client.createConnectorDocument(""), /请输入/);
});

test("Todoist connector invokes browser-style fetch without binding a receiver", async () => {
  function browserStyleFetch() {
    assert.equal(this, undefined);
    return Promise.resolve(new Response(JSON.stringify({ results: [], next_cursor: null }), { status: 200 }));
  }
  const client = new TodoistClient({ fetcher: browserStyleFetch });
  const document = await client.createConnectorDocument("test-token");
  assert.deepEqual(document.projects, []);
});
