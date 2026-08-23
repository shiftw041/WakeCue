import test from "node:test";
import assert from "node:assert/strict";
import { BrowserInputAdapter } from "../src/adapters/browser-input.js";

test("browser input is in scope only while its page is visible and focused", () => {
  const document = { visibilityState: "visible", hasFocus: () => true };
  const input = new BrowserInputAdapter({ document });
  assert.equal(input.isForeground(), true);

  document.hasFocus = () => false;
  assert.equal(input.isForeground(), false);

  document.hasFocus = () => true;
  document.visibilityState = "hidden";
  assert.equal(input.isForeground(), false);
});
