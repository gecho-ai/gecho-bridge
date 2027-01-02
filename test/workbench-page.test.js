"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const page = readFileSync(path.join(__dirname, "../src/ui/workbench.html"), "utf8");
const source = page.slice(page.indexOf("    function updateView("), page.indexOf("    // ---- 连接与登录状态 ----"));

/** 只运行页面里切换显示方式的代码，respond 代表宿主对切换请求的回应。 */
function loadView(respond) {
  const attributes = new Set();
  const body = { dataset: {}, toggleAttribute: (name, on) => (on ? attributes.add(name) : attributes.delete(name)) };
  const elements = {};
  const context = vm.createContext({
    document: { body, documentElement: { dataset: {} } },
    $: (id) => (elements[id] ||= {}),
    request: async (_method, params) => respond(params.mode)
  });
  vm.runInContext(`let mode = "inline"; let expanded = false;\n${source}\nglobalThis.toggleMode = toggleMode;`, context);
  return { toggle: () => context.toggleMode(), expanded: () => attributes.has("data-expanded"), body };
}

test("the page uses the host's fullscreen view when it is granted", async () => {
  const view = loadView((mode) => ({ mode }));
  await view.toggle();
  assert.equal(view.body.dataset.mode, "fullscreen");
  assert.equal(view.expanded(), false);
  await view.toggle();
  assert.equal(view.body.dataset.mode, "inline");
  assert.equal(view.expanded(), false);
});

for (const [name, respond] of [
  ["stays inline (WorkBuddy)", () => ({ mode: "inline" })],
  ["rejects the request", () => { throw new Error("unsupported"); }]
]) {
  test(`the page expands in place when the host ${name}`, async () => {
    const view = loadView(respond);
    await view.toggle();
    assert.equal(view.expanded(), true);
    await view.toggle();
    assert.equal(view.expanded(), false);
  });
}
