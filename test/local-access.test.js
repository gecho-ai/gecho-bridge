const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { test } = require("node:test");
const WebSocket = require("ws");
const { allowDevExtension, readDevExtensions } = require("../dev-extensions");
const { extensionOrigins, rejectHttpRequest } = require("../local-access");

const OFFICIAL_ID = "pjkaeenpekolahdbccjfenjcmanemlbj";
const DEV_ID = "a".repeat(32);
const OFFICIAL = `chrome-extension://${OFFICIAL_ID}`;
const EVIL = "https://evil.example";

const freePort = () => new Promise((resolve) => {
  const probe = http.createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

/** fetch 不允许设置 Host 和 Origin，所以直接用 http。 */
const send = (port, method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, method, path: url, headers }, (res) => {
    let text = "";
    res.on("data", (chunk) => { text += chunk; });
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
  });
  req.on("error", reject);
  req.end(body);
});

/** 连接成功返回 socket，被拒绝返回状态码。 */
const connect = (port, headers) => new Promise((resolve) => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
  socket.once("open", () => resolve(socket));
  socket.once("unexpected-response", (_req, res) => { res.resume(); resolve(res.statusCode); });
  socket.on("error", () => {});
});

async function startService(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-access-"));
  const [httpPort, wsPort] = [await freePort(), await freePort()];
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    stdio: "ignore",
    env: {
      ...process.env, GECHO_HTTP_PORT: httpPort, GECHO_WS_PORT: wsPort, GECHO_DATA_DIR: dataDir, GECHO_BROWSER: "chrome",
      GECHO_AUTO_LAUNCH_BROWSER: "0", GECHO_AUTO_OPEN_ONBOARDING_ON_FIRST_START: "0",
      GECHO_EXTENSION_CONNECT_TIMEOUT_MS: "1000", GECHO_EXTENSION_RECONNECT_PROBE_TIMEOUT_MS: "1000", GECHO_EXTENSION_READY_GRACE_MS: "0"
    }
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  t.after(async () => {
    child.kill();
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  for (let i = 0; i < 100; i++) {
    if (await send(httpPort, "GET", "/ping").catch(() => null)) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { child, dataDir, httpPort, wsPort };
}

/** 假扩展：对每个采集指令返回一条数据。 */
function answer(socket, data = [{ id: "1" }]) {
  const actions = [];
  socket.on("message", (raw) => {
    const { requestId, params } = JSON.parse(raw);
    actions.push(params.action);
    socket.send(JSON.stringify({ method: "action_result", requestId, data }));
  });
  return actions;
}

test("extension origins ignore anything that is not an extension id", () => {
  assert.deepEqual([...extensionOrigins([OFFICIAL_ID, DEV_ID, "*", EVIL, ""])], [OFFICIAL, `chrome-extension://${DEV_ID}`]);
});

test("development extensions are remembered and a damaged file is ignored", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-dev-ext-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  assert.deepEqual(readDevExtensions(dataDir), []);
  for (const id of ["", "*", EVIL, OFFICIAL]) assert.throws(() => allowDevExtension(dataDir, id), /扩展 ID/);
  allowDevExtension(dataDir, DEV_ID);
  const { extensions, file } = allowDevExtension(dataDir, ` ${DEV_ID} `);
  assert.deepEqual(extensions, [DEV_ID]);
  assert.deepEqual(readDevExtensions(dataDir), [DEV_ID]);
  fs.writeFileSync(file, "{");
  assert.deepEqual(readDevExtensions(dataDir), []);
});

test("requests are judged by host, origin and fetch site", () => {
  const rules = { port: 18793, websiteOrigins: new Set(["https://gecho.ai"]), isWebsitePath: (p) => p === "/ping", isPublicPage: (p) => p === "/onboarding" };
  const check = (headers, pathname = "/search", method = "GET") =>
    rejectHttpRequest({ method, headers: { host: "127.0.0.1:18793", ...headers } }, { ...rules, pathname });
  assert.equal(check({}), "");
  assert.equal(check({ host: "localhost:18793" }), "");
  assert.equal(check({ host: "[::1]:18793" }), "");
  assert.equal(check({ origin: "http://127.0.0.1:18793" }), "");
  assert.equal(check({ origin: "https://gecho.ai" }, "/ping"), "");
  assert.equal(check({ "sec-fetch-site": "none" }), "");
  assert.equal(check({ "sec-fetch-site": "cross-site" }, "/onboarding"), "");
  for (const headers of [
    { host: "evil.example:18793" }, { host: "127.0.0.1.evil.example:18793" }, { host: "" },
    { origin: EVIL }, { origin: "null" }, { origin: "http://127.0.0.1:3000" }, { origin: "https://gecho.ai" },
    { origin: "https://gecho.ai.evil.example" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }
  ]) assert.notEqual(check(headers), "", JSON.stringify(headers));
});

test("only the Gecho extension can connect", { timeout: 20_000 }, async (t) => {
  const { httpPort, wsPort } = await startService(t);
  for (const headers of [{ Origin: EVIL }, { Origin: "null" }, { Origin: `chrome-extension://${DEV_ID}` }, {}, { Origin: OFFICIAL, Host: "evil.example" }]) {
    assert.equal(await connect(wsPort, headers), 401, JSON.stringify(headers));
  }
  const connected = async () => JSON.parse((await send(httpPort, "GET", "/ping")).text).extensionConnected;
  assert.equal(await connected(), false);
  const failed = await send(httpPort, "POST", "/search", { body: JSON.stringify({ action: "tiktok_search", query: "x" }) });
  assert.equal(failed.status, 503);
  assert.match(failed.text, new RegExp(`allow-extension ${DEV_ID}`));

  // 商店版 1.3.8 不发送握手，连接后也要能用。
  const socket = await connect(wsPort, { Origin: OFFICIAL });
  t.after(() => socket.close());
  answer(socket);
  assert.equal(await connected(), true);
  // 已发布的本机客户端没有 Origin。
  const found = await send(httpPort, "POST", "/search", { body: JSON.stringify({ action: "tiktok_search", query: "便携榨汁杯" }) });
  assert.equal(found.status, 200);
});

test("a development extension can connect once registered, without a restart", { timeout: 20_000 }, async (t) => {
  const { dataDir, httpPort, wsPort } = await startService(t);
  assert.equal(await connect(wsPort, { Origin: `chrome-extension://${DEV_ID}` }), 401);
  const cli = spawnSync(process.execPath, [path.join(__dirname, "..", "bridge-service.js"), "allow-extension", DEV_ID], { env: { ...process.env, GECHO_DATA_DIR: dataDir }, encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  const socket = await connect(wsPort, { Origin: `chrome-extension://${DEV_ID}` });
  t.after(() => socket.close());
  answer(socket);
  socket.send(JSON.stringify({ method: "gecho_extension_handshake", params: { extensionId: DEV_ID, extensionVersion: "1.4.1", browser: "chrome" } }));
  assert.equal((await send(httpPort, "POST", "/search", { body: JSON.stringify({ action: "tiktok_search", query: "x" }) })).status, 200);
});

test("web pages cannot collect, read results or stop the service", { timeout: 20_000 }, async (t) => {
  const { child, httpPort, wsPort } = await startService(t);
  const socket = await connect(wsPort, { Origin: OFFICIAL });
  t.after(() => socket.close());
  const actions = answer(socket);
  const body = JSON.stringify({ action: "tiktok_search", query: "x" });
  for (const origin of [EVIL, "null", "https://gecho.ai"]) {
    const headers = { Origin: origin, "Content-Type": "text/plain" };
    for (const url of ["/search", "/action", "/async-action", "/shutdown", "/onboarding/open-store"]) {
      assert.equal((await send(httpPort, "POST", url, { headers, body })).status, 403, `${origin} ${url}`);
    }
    for (const url of ["/async-status?jobId=x", "/collect-stats"]) assert.equal((await send(httpPort, "GET", url, { headers })).status, 403);
  }
  assert.equal((await send(httpPort, "GET", "/ping", { headers: { Host: "evil.example" } })).status, 403);
  assert.equal((await send(httpPort, "GET", "/collect-stats", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  const preflight = await send(httpPort, "OPTIONS", "/search", { headers: { Origin: EVIL } });
  assert.equal(preflight.status, 403);
  assert.equal(preflight.headers["access-control-allow-origin"], undefined);
  assert.deepEqual(actions, []);
  assert.equal(child.exitCode, null);
});

test("the website and the onboarding page keep working", { timeout: 20_000 }, async (t) => {
  const { httpPort } = await startService(t);
  const website = { Origin: "https://gecho.ai", "Sec-Fetch-Site": "cross-site" };
  for (const url of ["/ping", "/scheduled-jobs"]) {
    const response = await send(httpPort, "GET", url, { headers: website });
    assert.equal(response.status, 200);
    assert.equal(response.headers["access-control-allow-origin"], "https://gecho.ai");
  }
  assert.equal((await send(httpPort, "OPTIONS", "/scheduled-jobs/task-ref/a", { headers: website })).status, 204);
  assert.equal((await send(httpPort, "GET", "/onboarding", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 200);
  assert.equal((await send(httpPort, "GET", "/onboarding/status", { headers: { "Sec-Fetch-Site": "same-origin" } })).status, 200);
  const recheck = await send(httpPort, "POST", "/onboarding/recheck", { headers: { Origin: `http://127.0.0.1:${httpPort}`, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(recheck.status, 200);
});

test("bad and oversized bodies get a clear status", { timeout: 20_000 }, async (t) => {
  const { httpPort } = await startService(t);
  for (const url of ["/search", "/async-action"]) {
    assert.equal((await send(httpPort, "POST", url, { body: "{" })).status, 400);
    assert.equal((await send(httpPort, "POST", url, { body: JSON.stringify({ action: "x", q: "a".repeat(1024 * 1024) }) })).status, 413);
  }
});

test("collecting never overwrites a file the user already has", { timeout: 20_000 }, async (t) => {
  const { dataDir, httpPort, wsPort } = await startService(t);
  const socket = await connect(wsPort, { Origin: OFFICIAL });
  t.after(() => socket.close());
  answer(socket);
  const mine = path.join(dataDir, "mine.json");
  fs.writeFileSync(mine, "keep");
  const post = async (url, body) => JSON.parse((await send(httpPort, "POST", url, { body: JSON.stringify(body) })).text);
  const search = await post("/search", { action: "tiktok_search", query: "x", save_dir: mine });
  assert.equal(search.success, true);
  assert.match(search.saveWarning, /没有覆盖/);
  assert.deepEqual(JSON.parse(fs.readFileSync(search.savePath, "utf8")), [{ id: "1" }]);

  const batch = { action: "batch_collect", tool: "tiktok_video", concurrency: 1, items: [{ target: "a", action: "tiktok_video", params: { url: "a" } }] };
  for (const request of [{ action: "tiktok_insight", query: "x" }, batch]) {
    const { jobId } = await post("/async-action", { ...request, save_dir: mine });
    let job;
    for (let i = 0; i < 100; i++) {
      job = JSON.parse((await send(httpPort, "GET", `/async-status?jobId=${jobId}`)).text);
      if (job.status !== "running") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(job.status, "completed");
    assert.match(job.saveWarning, /没有覆盖/);
    assert.notEqual(job.savePath, mine);
  }
  assert.equal(fs.readFileSync(mine, "utf8"), "keep");
});
