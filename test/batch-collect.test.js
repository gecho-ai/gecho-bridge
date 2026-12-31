const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { test } = require("node:test");
const WebSocket = require("ws");
const { batchMeta, describeBatch, runBatch, toBatchItemResult, toBatchRequest } = require("../batch-collect");
const { toCommunityRequest } = require("../community-tools");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const passThrough = (tool, args) => ({ action: tool, params: args });
const items = (...targets) => targets.map((target) => ({ target, action: "tiktok_video", params: { url: target } }));
const run = (options) => runBatch({ concurrency: 2, startGapMs: 0, pollMs: 5, ...options });

test("one request is built per target and shares the other arguments", () => {
  const request = toBatchRequest({ tool: "tiktok_video", targets: ["a", " b ", "a"], args: { targetCount: 50, save_dir: "/x" }, save_dir: "/tmp" }, passThrough);
  assert.deepEqual(request.params, {
    tool: "tiktok_video", concurrency: 3, save_dir: "/tmp",
    items: [{ target: "a", action: "tiktok_video", params: { targetCount: 50, url: "a" } }, { target: "b", action: "tiktok_video", params: { targetCount: 50, url: "b" } }]
  });
  const community = toBatchRequest({ tool: "community_collect", targets: ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "blender"], args: { platform: "youtube" } }, (_tool, args) => toCommunityRequest(args));
  assert.deepEqual(community.params.items.map((item) => item.action), ["youtube_video_detail", "youtube_video_search"]);
  assert.equal(toBatchRequest({ tool: "amazon_search", targets: ["a", "b"], concurrency: 4 }, passThrough).params.concurrency, 1);
});

test("invalid batches are rejected before a browser is opened", () => {
  const build = (input) => () => toBatchRequest(input, passThrough);
  assert.throws(build({ tool: "rm", targets: ["a"] }), /tool/);
  assert.throws(build({ tool: "toString", targets: ["a"] }), /tool/);
  assert.throws(build({ tool: "tiktok_video", targets: [] }), /targets/);
  assert.throws(build({ tool: "tiktok_video", targets: Array.from({ length: 51 }, (_, index) => String(index)) }), /targets/);
  assert.throws(build({ tool: "tiktok_video", targets: ["a"], concurrency: 5 }), /concurrency/);
  assert.throws(() => toBatchRequest({ tool: "community_collect", targets: ["https://example.com/x"], args: { platform: "youtube" } }, (_tool, args) => toCommunityRequest(args)), /example\.com.*YouTube/);
});

test("misspelled arguments are rejected instead of silently using defaults", () => {
  const build = (args) => () => toBatchRequest({ tool: "tiktok_video", targets: ["a"], args }, passThrough, () => ["url", "targetCount", "save_dir"]);
  assert.throws(build({ maxComments: 100 }), /maxComments.*targetCount/);
  assert.doesNotThrow(build({ targetCount: 100, save_dir: "/x" }));
  assert.doesNotThrow(build(undefined));
});

test("targets run side by side within the limit and keep their order", async () => {
  let active = 0;
  let peak = 0;
  const slots = new Set();
  const { results } = await run({
    items: items("a", "b", "c", "d"),
    runItem: async ({ target }, slot) => {
      slots.add(slot);
      peak = Math.max(peak, ++active);
      await wait(target === "a" ? 30 : 5);
      active--;
      if (target === "b") throw new Error("boom");
      return { status: "ok", count: 1 };
    }
  });
  assert.equal(peak, 2);
  assert.deepEqual([...slots].sort(), [0, 1]);
  assert.deepEqual(results.map(({ target, status }) => [target, status]), [["a", "ok"], ["b", "failed"], ["c", "ok"], ["d", "ok"]]);
});

test("new targets wait while the user handles a check, and the rest are skipped if it is not completed", async () => {
  let waiting = true;
  const started = [];
  setTimeout(() => { waiting = false; }, 30);
  const at = Date.now();
  const { results, stopCode } = await run({
    concurrency: 1, items: items("a", "b", "c"), isWaitingUser: () => waiting,
    runItem: async ({ target }) => {
      started.push(target);
      return target === "b" ? { status: "failed", errorCode: "VERIFICATION_REQUIRED" } : { status: "ok" };
    }
  });
  assert.ok(Date.now() - at >= 25);
  assert.deepEqual(started, ["a", "b"]);
  assert.equal(stopCode, "VERIFICATION_REQUIRED");
  const meta = batchMeta({ results, stopCode });
  assert.deepEqual([meta.ok, meta.failed, meta.skipped, meta.reason], [1, 1, 1, "stopped_verification_required"]);
  const partial = await run({ concurrency: 1, items: items("a", "b"), runItem: async () => ({ status: "partial", reason: "blocked" }) });
  assert.equal(partial.stopCode, "BLOCKED");
  const mismatch = await run({ concurrency: 1, items: items("a", "b"), runItem: async () => ({ status: "failed", errorCode: "TTS_REGION_MISMATCH" }) });
  assert.equal(mismatch.stopCode, "");
});

test("a batch stops after two videos in a row come back without comments", async () => {
  const reasons = { a: "COMMENTS_RESTRICTED", b: "", c: "COMMENTS_RESTRICTED", d: "COMMENTS_RESTRICTED" };
  const { results, stopCode } = await run({
    concurrency: 1, items: items("a", "b", "c", "d", "e"),
    runItem: async ({ target }) => (reasons[target] ? { status: "partial", reason: reasons[target] } : { status: "ok" })
  });
  assert.equal(stopCode, "COMMENTS_RESTRICTED");
  assert.deepEqual(results.map(({ status }) => status), ["partial", "ok", "partial", "partial", "skipped"]);
  const item = toBatchItemResult({ data: [{ comment_count: 1988, comment_list: [] }], meta: { status: "partial", reason: "COMMENTS_RESTRICTED" } });
  const text = describeBatch([{ target: "a", ...item }]);
  assert.match(text, /评论 0 条（页面显示共 1988 条）/);
  assert.match(text, /临时限制/);
});

test("extension results become one entry per target", () => {
  assert.deepEqual(toBatchItemResult({ data: [{ id: 1, comment_list: ["x", "y"] }] }), { status: "ok", count: 1, commentCount: 2, data: [{ id: 1, comment_list: ["x", "y"] }] });
  assert.equal(toBatchItemResult({ data: [{ error: true }], errorCode: "X" }).errorCode, "X");
  assert.deepEqual(toBatchItemResult({ data: [], meta: { status: "empty" } }), { status: "ok", count: 0, reason: "no_result" });
  assert.equal(toBatchItemResult({ data: [{}], meta: { status: "partial", reason: "timeout" } }).reason, "timeout");
  const text = describeBatch([{ target: "a", status: "ok", count: 1, commentCount: 2, data: [{ id: 1 }] }, { target: "b", status: "failed", errorCode: "X" }], "/tmp/r.json");
  assert.match(text, /1\. a：ok，1 条，评论 2 条\n2\. b：failed（X）/);
});

const freePort = () => new Promise((resolve) => {
  const probe = http.createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

test("a batch runs through the service to the extension and saves every target", { timeout: 20_000 }, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-batch-"));
  const [httpPort, wsPort] = [await freePort(), await freePort()];
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    stdio: "ignore",
    env: { ...process.env, GECHO_HTTP_PORT: httpPort, GECHO_WS_PORT: wsPort, GECHO_DATA_DIR: dataDir, GECHO_AUTO_LAUNCH_BROWSER: "0", GECHO_AUTO_OPEN_ONBOARDING_ON_FIRST_START: "0" }
  });
  t.after(async () => {
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const request = async (url, body) => (await fetch(`http://127.0.0.1:${httpPort}${url}`, body && { method: "POST", body: JSON.stringify(body) })).json();
  for (let i = 0; i < 100; i++) {
    if (await request("/ping").catch(() => null)) break;
    await wait(50);
  }

  const socket = new WebSocket(`ws://127.0.0.1:${wsPort}`, { origin: "chrome-extension://pjkaeenpekolahdbccjfenjcmanemlbj" });
  const commands = [];
  let active = 0;
  let peak = 0;
  socket.on("message", async (raw) => {
    const { requestId, params } = JSON.parse(raw);
    if (params?.action === "get_collect_stats") return socket.send(JSON.stringify({ method: "action_result", requestId, data: { tasks: 3 } }));
    if (!requestId) return;
    commands.push(params);
    peak = Math.max(peak, ++active);
    await wait(1800);
    active--;
    socket.send(JSON.stringify({ method: "action_result", requestId, data: [{ url: params.params.url, comment_list: ["hi"] }] }));
  });
  await new Promise((resolve) => socket.once("open", resolve));
  t.after(() => socket.close());

  const started = await request("/async-action", { action: "batch_collect", tool: "tiktok_video", concurrency: 2, items: items("a", "b", "c") });
  assert.equal(started.success, true);
  let job;
  for (let i = 0; i < 150; i++) {
    job = await request(`/async-status?jobId=${started.jobId}`);
    if (job.status !== "running") break;
    await wait(100);
  }
  assert.equal(job.status, "completed", job.error);
  assert.equal(peak, 2);
  assert.deepEqual(job.data.map(({ target, status, commentCount }) => [target, status, commentCount]), [["a", "ok", 1], ["b", "ok", 1], ["c", "ok", 1]]);
  assert.deepEqual([...new Set(commands.map(({ params }) => params.windowSlot))].sort(), [0, 1]);
  assert.equal(commands[0].params.collectLimitMs, 25 * 60_000);
  assert.equal(JSON.parse(fs.readFileSync(started.savePath, "utf8")).length, 3);
  assert.equal(fs.readdirSync(path.join(dataDir, "history")).length, 3);
  assert.deepEqual(await request("/collect-stats"), { tasks: 3 });

  // 同一目标再采一次，历史里多一份，结果文件仍是最新一次。
  const single = () => request("/action", { action: "tiktok_video", url: "a" });
  const [first, second] = [await single(), await single()];
  assert.equal(first.savePath, second.savePath);
  assert.notEqual(first.historyPath, second.historyPath);
  assert.equal(fs.readdirSync(path.dirname(second.historyPath)).length, 3);
  assert.match(fs.readFileSync(path.join(dataDir, "bridge_events.jsonl"), "utf8"), /batch_finished/);
});
