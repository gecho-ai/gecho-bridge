const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { WebSocket } = require("ws");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
const { compareVersions, planService } = require("../src/service/compatibility");
const { version } = require("../package.json");

const root = path.resolve(__dirname, "..");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("versions compare by number, and a prerelease is older than its release", () => {
  assert.ok(compareVersions("1.10.0", "1.9.9") > 0);
  assert.ok(compareVersions("1.2.0-beta.2", "1.2.0") < 0);
  assert.ok(compareVersions("1.2.0-beta.10", "1.2.0-beta.2") > 0);
  assert.equal(compareVersions("1.2.0", "1.2.0"), 0);
});

test("only a newer version replaces an idle service that speaks the same protocol", () => {
  const own = { version: "1.2.0", servicePath: "/a/server.js", sourceMtimeMs: 5000, dataDir: "" };
  const running = { serviceProtocolVersion: 2, packageVersion: "1.2.0", servicePath: "/b/server.cjs", startedAt: 1, dataDir: "/data", activeTasks: 0 };
  const plan = (info, changes = {}) => planService({ ...running, ...info }, { ...own, ...changes });

  assert.equal(planService(null, own), "start");
  assert.equal(plan({}), "use", "another copy of the same version is not compared by file time");
  assert.equal(plan({ packageVersion: "1.3.0" }), "use");
  assert.equal(plan({ packageVersion: "1.1.0" }), "replace");
  assert.equal(plan({ packageVersion: "1.1.0", activeTasks: 1 }), "use", "a running task is never interrupted");
  assert.equal(plan({ servicePath: "/a/server.js" }), "replace", "the same file changed after the service started");
  assert.equal(plan({}, { dataDir: "/other" }), "replace");
  assert.equal(plan({ packageVersion: "1.3.0" }, { dataDir: "/other" }), "use");
  assert.equal(plan({ serviceProtocolVersion: 1 }), "replace");
  assert.equal(plan({ serviceProtocolVersion: 1, activeTasks: 1 }), "wait");
  assert.equal(plan({ serviceProtocolVersion: 3 }), "upgrade");
});

function freePort() {
  return new Promise((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** 一台没有 Bridge 的机器：独立的端口、数据目录和插件副本，不含 node_modules。 */
async function createMachine(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-lifecycle-"));
  const [httpPort, wsPort] = [await freePort(), await freePort()];
  const env = {
    ...process.env,
    GECHO_HTTP_PORT: String(httpPort), GECHO_WS_PORT: String(wsPort), GECHO_DATA_DIR: path.join(dir, "data"),
    GECHO_AUTO_LAUNCH_BROWSER: "0", GECHO_AUTO_OPEN_ONBOARDING_ON_FIRST_START: "0"
  };
  const request = async (pathname, body) => {
    const response = await fetch(`http://127.0.0.1:${httpPort}${pathname}`, body && { method: "POST", body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  t.after(async () => {
    await request("/shutdown?force=1", {}).catch(() => null);
    for (let i = 0; i < 50 && await request("/ping").catch(() => null); i += 1) await wait(100);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** 安装一份指定版本的插件并连接，返回 MCP 客户端。 */
  async function connect(pluginVersion = version) {
    const target = path.join(dir, `gecho-${pluginVersion}`);
    if (!fs.existsSync(target)) {
      fs.cpSync(path.join(root, "plugins", "gecho"), target, { recursive: true });
      for (const file of ["mcp-app.cjs", "server.cjs"]) {
        const bundle = path.join(target, "server", file);
        const source = fs.readFileSync(bundle, "utf8");
        const changed = source.replaceAll(`version: "${version}"`, `version: "${pluginVersion}"`);
        if (pluginVersion !== version) assert.notEqual(changed, source, "bundle should contain the package version");
        fs.writeFileSync(bundle, changed);
      }
    }
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [path.join(target, "server", "mcp-app.cjs"), "--stdio"], cwd: dir, env, stderr: "ignore"
    }));
    t.after(() => client.close());
    return client;
  }

  const open = async (client) => (await client.callTool({ name: "open_gecho", arguments: {} }));
  const ping = async () => (await request("/ping")).body;

  /** 连上一个假扩展；release() 之前采集一直不返回。 */
  async function connectExtension() {
    const held = [];
    let socket;
    let closed = false;
    const onMessage = (raw) => {
      const { requestId, params } = JSON.parse(raw);
      if (requestId && params?.action === "tiktok_search") held.push(requestId);
      else if (requestId) socket.send(JSON.stringify({ method: "action_result", requestId, data: { loggedIn: true } }));
    };
    // 与真实扩展一样，断开后不断重连。
    const open = () => new Promise((resolve) => {
      socket = new WebSocket(`ws://127.0.0.1:${wsPort}`, { origin: "chrome-extension://pjkaeenpekolahdbccjfenjcmanemlbj" });
      socket.on("message", onMessage);
      socket.on("error", () => {});
      socket.once("open", resolve);
      socket.once("close", () => { if (!closed) setTimeout(open, 200); });
    });
    await open();
    t.after(() => { closed = true; socket.terminate(); });
    return {
      waitForTask: async () => { while (!held.length) await wait(20); },
      release: () => { for (const requestId of held.splice(0)) socket.send(JSON.stringify({ method: "action_result", requestId, data: [{ id: "1", title: "A" }] })); }
    };
  }

  return { connect, connectExtension, env, httpPort, open, ping, request };
}

test("a plugin without any Bridge starts its own and names the next step", { timeout: 40_000 }, async (t) => {
  const machine = await createMachine(t);
  const client = await machine.connect();
  const result = await machine.open(client);
  const { bridge, nextStep } = result.structuredContent;
  assert.equal(bridge.online, true);
  assert.equal(nextStep.code, "connect_extension");
  assert.match(nextStep.url, /^https:\/\//);
  assert.match(result.content[0].text, /下一步：.*Gecho 扩展/);
  assert.match((await machine.ping()).servicePath, /server\.cjs$/);

  await machine.connectExtension();
  assert.equal((await machine.open(client)).structuredContent.nextStep.code, "ready");
});

test("hosts starting together share one service", { timeout: 40_000 }, async (t) => {
  const machine = await createMachine(t);
  const clients = await Promise.all([machine.connect(), machine.connect(), machine.connect()]);
  const results = await Promise.all(clients.map(machine.open));
  assert.deepEqual(results.map((result) => result.structuredContent.bridge.online), [true, true, true]);
});

test("different versions coexist and never interrupt a running collection", { timeout: 60_000 }, async (t) => {
  const machine = await createMachine(t);
  const client = await machine.connect();
  await machine.open(client);
  const { pid } = await machine.ping();
  const extension = await machine.connectExtension();

  const older = await machine.connect("0.9.0");
  assert.equal((await machine.open(older)).structuredContent.bridge.version, version, "an older client uses the newer service");

  const collecting = client.callTool({ name: "tiktok_search", arguments: { query: "x" } });
  await extension.waitForTask();
  assert.equal((await machine.ping()).activeTasks, 1);

  const refused = await machine.request("/shutdown", {});
  assert.equal(refused.status, 409);
  assert.equal(refused.body.errorCode, "BRIDGE_BUSY");
  const stop = spawnSync(process.execPath, ["bridge-service.js", "stop"], { cwd: root, env: machine.env, encoding: "utf8" });
  assert.equal(stop.status, 1);
  assert.match(stop.stderr, /正在执行 1 个任务/);

  const newer = await machine.connect("99.0.0");
  await machine.open(newer);
  assert.equal((await machine.ping()).pid, pid, "a newer client waits while tasks run");

  extension.release();
  const result = await collecting;
  assert.notEqual(result.isError, true, result.content[0].text);
  assert.equal(result.structuredContent.items[0].title, "A");
  assert.equal((await machine.ping()).activeTasks, 0);

  await machine.open(newer);
  const replaced = await machine.ping();
  assert.equal(replaced.packageVersion, "99.0.0", "the newer version takes over once idle");
  await machine.open(client);
  assert.equal((await machine.ping()).pid, replaced.pid, "the older version does not take it back");
});

test("when the port is taken the host still gets an explanation", { timeout: 40_000 }, async (t) => {
  const machine = await createMachine(t);
  const blocker = http.createServer((_req, res) => { res.statusCode = 404; res.end("{}"); });
  await new Promise((resolve) => blocker.listen(machine.httpPort, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => { blocker.close(resolve); blocker.closeAllConnections(); }));

  const client = await machine.connect();
  const { nextStep } = (await machine.open(client)).structuredContent;
  assert.equal(nextStep.code, "start_bridge");
  assert.match(nextStep.message, /端口/);
  const search = await client.callTool({ name: "tiktok_search", arguments: { query: "x" } });
  assert.equal(search.isError, true);
  assert.match(search.content[0].text, /端口/);
});
