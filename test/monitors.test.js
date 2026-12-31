"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { saveResultHistory } = require("../result-history");
const { createMonitorRuntime } = require("../src/monitors/runtime");
const { callTool } = require("../src/mcp/call-tool");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const textOf = (result) => result.content[0].text;

/** 只含监控的 Bridge；collected 决定每次采到什么，返回错误码表示失败。 */
async function createBridge(t, collected) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-monitors-"));
  const batches = [];
  let runtime;
  const startBatch = (payload) => {
    batches.push(payload);
    const finished = Promise.all(payload.items.map(async ({ target, action, params }) => {
      const data = collected(target, batches.length);
      if (typeof data === "string") return { target, status: "failed", errorCode: data, errorMessage: "需要登录" };
      const { items, meta } = Array.isArray(data) ? { items: data } : data;
      return { target, status: "ok", historyPath: await saveResultHistory({ dataDir, fileName: `${action}_${target}_results.json`, action, params, data: items, meta }) };
    }));
    return { jobId: `job-${batches.length}`, finished };
  };
  const open = () => { runtime = createMonitorRuntime({ dataDir, startBatch, startDelayMs: 0 }); runtime.start(); };
  open();
  const sendJson = (res, body, status = 200) => { res.statusCode = status; res.end(JSON.stringify(body)); };
  const readJsonBody = async (req) => { let text = ""; for await (const chunk of req) text += chunk; return JSON.parse(text); };
  const server = http.createServer(async (req, res) => {
    if (req.url === "/ping") return sendJson(res, { status: "ok", dataDir, extensionConnected: false, monitors: runtime.summary() });
    if (!(await runtime.handleRequest(req, res, { pathname: req.url, readJsonBody, sendJson }))) sendJson(res, { error: "Not found" }, 404);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.GECHO_BRIDGE_URL = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { runtime.stop(); server.close(); delete process.env.GECHO_BRIDGE_URL; fs.rmSync(dataDir, { recursive: true, force: true }); });

  const find = async (id) => (await callTool("list_monitors", { monitorId: id })).structuredContent.monitors[0];
  return {
    batches, dataDir, find,
    summary: () => runtime.summary(),
    restart: () => { runtime.stop(); open(); },
    run: async (id) => {
      const before = (await find(id)).runs.length;
      const started = await callTool("update_monitor", { monitorId: id, action: "run" });
      assert.notEqual(started.isError, true, textOf(started));
      for (let i = 0; i < 100; i += 1) {
        const monitor = await find(id);
        if (!monitor.running && monitor.runs.length > before) return monitor;
        await wait(10);
      }
      throw new Error("monitor did not finish");
    }
  };
}

const create = async (args) => {
  const result = await callTool("create_monitor", args);
  assert.notEqual(result.isError, true, textOf(result));
  return result.structuredContent.monitors[0];
};
const product = (price, extra) => [{ asin: "A1", title: "Cup", price, productUrl: "https://www.amazon.com/dp/A1", ...extra }];

test("the first run is a baseline and later runs report product changes", async (t) => {
  const prices = ["$10.00", "$10.00", "$8.00"];
  const bridge = await createBridge(t, (_target, run) => product(prices[run - 1]));
  const monitor = await create({ tool: "amazon_product", targets: ["A1"], time: "08:30" });
  assert.deepEqual([monitor.schedule.type, monitor.schedule.time, monitor.enabled], ["daily", "08:30", true]);
  assert.ok(Date.parse(monitor.nextRunAt) > Date.now());

  assert.equal((await bridge.run(monitor.id)).runs[0].report.targets[0].baseline, true);
  assert.equal((await bridge.run(monitor.id)).runs[0].report.hasUpdate, false);
  const { runs } = await bridge.run(monitor.id);
  assert.equal(runs.length, 3);
  assert.deepEqual(runs[0].report.targets[0].changed[0].changes, [{ name: "price", before: 10, after: 8 }]);
  const list = await callTool("list_monitors", {});
  assert.match(textOf(list), /价格 10 → 8/);
  assert.equal(list.structuredContent.monitors[0].runs.length, 1, "the list only carries the latest run");
  assert.match(textOf(await callTool("open_gecho", {})), /1 个有更新/);
});

test("content counts as new only when it was published after the last collection", async (t) => {
  const video = (id, days) => ({ id, title: id, author: "a", playCount: 1, publishedAt: new Date(Date.now() - days * 86400000).toISOString() });
  const runs = [{ items: [video("v1", 9)], meta: { status: "partial" } }, [video("v1", 9), video("old", 30), video("new", 0)]];
  const bridge = await createBridge(t, (_target, run) => runs[run - 1]);
  const { id } = await create({ tool: "tiktok_influencer", targets: ["creator"] });
  assert.equal(bridge.batches.length, 0, "creating a monitor does not open the browser");
  await bridge.run(id);
  assert.equal(bridge.batches[0].items[0].params.targetCount, 20);
  const [target] = (await bridge.run(id)).runs[0].report.targets;
  assert.deepEqual(target.added.map((entity) => entity.id), ["new"]);
  assert.doesNotMatch(JSON.stringify(target), /不再出现|removed/);
});

test("repeated failures pause a monitor, and resuming starts counting again", async (t) => {
  let failing = true;
  const bridge = await createBridge(t, () => (failing ? "LOGIN_REQUIRED" : product("$1")));
  const { id } = await create({ tool: "amazon_product", targets: ["A1"] });
  assert.equal((await bridge.run(id)).enabled, true);
  await bridge.run(id);
  const paused = await bridge.run(id);
  assert.deepEqual([paused.enabled, paused.nextRunAt, paused.runs[0].errorCode], [false, null, "LOGIN_REQUIRED"]);
  bridge.restart();
  assert.match(textOf(await callTool("list_monitors", {})), /连续 3 次失败/);
  assert.equal(bridge.summary().failed, 1);

  await callTool("update_monitor", { monitorId: id, action: "resume" });
  assert.equal((await bridge.run(id)).enabled, true, "one more failure does not pause it at once");
  failing = false;
  assert.equal((await bridge.run(id)).runs[0].status, "completed");
});

test("one failed target does not fail the others", async (t) => {
  const bridge = await createBridge(t, (target) => (target === "bad" ? "NO_DATA" : product("$1")));
  const { id } = await create({ tool: "amazon_product", targets: ["A1", "bad"] });
  const { runs } = await bridge.run(id);
  assert.equal(runs[0].status, "completed");
  assert.deepEqual(runs[0].report.targets.map(({ status }) => status), ["ok", "failed"]);
});

test("monitors can be edited, survive a restart and are deleted without their results", async (t) => {
  const bridge = await createBridge(t, () => product("$1"));
  const { id } = await create({ tool: "amazon_product", targets: ["A1"], name: "杯子", days: [1, 3] });
  await bridge.run(id);
  await callTool("update_monitor", { monitorId: id, action: "edit", time: "21:05" });
  await callTool("update_monitor", { monitorId: id, action: "pause" });
  bridge.restart();
  const saved = await bridge.find(id);
  assert.deepEqual([saved.name, saved.schedule.time, saved.schedule.days, saved.enabled, saved.runs.length], ["杯子", "21:05", [1, 3], false, 1]);
  assert.equal((await callTool("update_monitor", { monitorId: id, action: "delete" })).structuredContent.monitors.length, 0);
  assert.equal((await callTool("list_results", {})).structuredContent.results.length, 1);
  assert.equal((await callTool("list_monitors", { monitorId: id })).isError, true);
});

test("invalid monitors and too many targets are rejected", async (t) => {
  await createBridge(t, () => product("$1"));
  for (const args of [
    { tool: "tiktok_insight", targets: ["x"] }, { tool: "amazon_product", targets: [] }, { tool: "amazon_product", targets: ["A"], time: "25:00" },
    { tool: "amazon_product", targets: ["A"], days: [7] }, { tool: "amazon_product", targets: ["A"], args: { wrong: 1 } },
    { tool: "amazon_product", targets: Array.from({ length: 21 }, (_, index) => `A${index}`) }
  ]) assert.equal((await callTool("create_monitor", args)).isError, true, JSON.stringify(args).slice(0, 80));
  const twenty = Array.from({ length: 20 }, (_, index) => `A${index}`);
  await create({ tool: "amazon_product", targets: twenty });
  await create({ tool: "amazon_product", targets: twenty });
  assert.match(textOf(await callTool("create_monitor", { tool: "amazon_product", targets: twenty })), /最多 50 个目标/);
});
