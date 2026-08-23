import test from "node:test";
import assert from "node:assert/strict";
import { desktopAwareFetch } from "../src/adapters/desktop-fetch.js";

test("desktop fetch uses the native browser path outside Tauri", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(String(url), { status: 200 });
  try {
    const response = await desktopAwareFetch("http://127.0.0.1:11434/api/tags");
    assert.equal(await response.text(), "http://127.0.0.1:11434/api/tags");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("desktop fetch maps the restricted Tauri command to a Response", async () => {
  const originalTauri = globalThis.__TAURI__;
  let invocation;
  globalThis.__TAURI__ = { core: { invoke: async (command, payload) => {
    invocation = { command, payload };
    return { status: 200, headers: { "content-type": "application/json" }, body: "{\"models\":[]}" };
  } } };
  try {
    const response = await desktopAwareFetch("http://127.0.0.1:11434/api/tags", { headers: { Accept: "application/json" } });
    assert.equal(invocation.command, "desktop_http_request");
    assert.equal(invocation.payload.request.method, "GET");
    assert.equal((await response.json()).models.length, 0);
  } finally {
    if (originalTauri === undefined) delete globalThis.__TAURI__;
    else globalThis.__TAURI__ = originalTauri;
  }
});
