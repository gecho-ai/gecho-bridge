const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

const { buildClaudeDesktop } = require("../scripts/build-claude-desktop");
const { listTools, toolNames } = require("../src/tools/definitions");

const root = path.resolve(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");
const readJson = (...parts) => JSON.parse(read(...parts));
const pluginDir = path.join(root, "plugins", "gecho");

test("marketplace points at an existing Codex plugin", () => {
  const marketplace = readJson(".agents", "plugins", "marketplace.json");
  const entry = marketplace.plugins.find((plugin) => plugin.name === "gecho");
  assert.ok(entry, "gecho should be listed");
  assert.equal(entry.source.source, "local");
  const manifestPath = path.join(root, entry.source.path, ".codex-plugin", "plugin.json");
  assert.equal(JSON.parse(fs.readFileSync(manifestPath, "utf8")).name, "gecho");
});

test("plugin MCP config launches the bundled server in stdio mode", () => {
  const manifest = readJson("plugins", "gecho", ".codex-plugin", "plugin.json");
  assert.equal(manifest.mcpServers, "./codex.mcp.json");
  assert.ok(!fs.existsSync(path.join(pluginDir, ".mcp.json")), "Claude Code would also load it, with a path it cannot resolve");
  const server = readJson("plugins", "gecho", "codex.mcp.json").mcpServers.gecho;
  assert.equal(server.command, "node");
  assert.deepEqual(server.args, ["./server/mcp-app.cjs", "--stdio"]);
  assert.ok(fs.existsSync(path.join(pluginDir, server.args[0])));
});

test("Claude Code installs the same plugin directory", () => {
  const entry = readJson(".claude-plugin", "marketplace.json").plugins.find((plugin) => plugin.name === "gecho");
  assert.equal(path.join(root, entry.source), pluginDir);
  const server = readJson("plugins", "gecho", ".claude-plugin", "plugin.json").mcpServers.gecho;
  assert.equal(server.command, "node");
  assert.ok(fs.existsSync(server.args[0].replace("${CLAUDE_PLUGIN_ROOT}", pluginDir)));
});

test("WorkBuddy installs the same plugin directory", async () => {
  const marketplace = readJson(".codebuddy-plugin", "marketplace.json");
  assert.equal(marketplace.name, "gecho-bridge");
  const entry = marketplace.plugins.find((plugin) => plugin.name === "gecho");
  assert.equal(path.join(root, entry.source), pluginDir);

  const server = readJson("plugins", "gecho", ".codebuddy-plugin", "plugin.json").mcpServers.gecho;
  const client = new Client({ name: "workbuddy", version: "0.0.0" });
  try {
    await client.connect(new StdioClientTransport({
      command: server.command,
      args: server.args.map((value) => value.replace("${CODEBUDDY_PLUGIN_ROOT}", pluginDir)),
      env: { ...process.env, GECHO_BRIDGE_URL: "http://127.0.0.1:9" },
    }));
    assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name), toolNames);
    // WorkBuddy 要求结果也带页面地址；没有页面的工具不带。
    const opened = await client.callTool({ name: "open_gecho", arguments: {} });
    assert.equal(opened._meta.ui.resourceUri, "ui://gecho/workbench.html");
    const listed = await client.callTool({ name: "list_results", arguments: {} });
    assert.equal(listed._meta?.ui, undefined);
  } finally {
    await client.close();
  }
});

test("every host package has the same version", () => {
  const versions = [["gecho", ".codex-plugin", "plugin.json"], ["gecho", ".claude-plugin", "plugin.json"], ["gecho", ".codebuddy-plugin", "plugin.json"], ["claude-desktop", "manifest.json"], ["dsh-gecho", "package.json"]]
    .map((file) => readJson("plugins", ...file).version);
  assert.equal(new Set(versions).size, 1, versions.join(", "));
});

test("the shared skill only names tools the model can call", () => {
  const skill = read("plugins", "gecho", "skills", "gecho", "SKILL.md");
  const modelTools = listTools({ pages: false }).map(({ name }) => name);
  const named = [...skill.matchAll(/`([a-z0-9]+(?:_[a-z0-9]+)+)`/g)].map((match) => match[1]);
  assert.ok(named.length > 15);
  for (const name of named) assert.ok(modelTools.includes(name), name);
});

test("the Claude Desktop package runs after being unpacked", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-mcpb-test-"));
  const client = new Client({ name: "claude-ai", version: "0.0.0" });
  try {
    execFileSync("unzip", ["-q", buildClaudeDesktop(dir), "-d", path.join(dir, "app")]);
    const { server } = JSON.parse(fs.readFileSync(path.join(dir, "app", "manifest.json"), "utf8"));
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: server.mcp_config.args.map((value) => value.replace("${__dirname}", path.join(dir, "app"))),
      env: { ...process.env, GECHO_BRIDGE_URL: "http://127.0.0.1:9" },
    }));
    assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name), toolNames);
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("committed plugin bundle is up to date with the workbench page", () => {
  assert.equal(read("plugins", "gecho", "server", "workbench.html"), read("src", "ui", "workbench.html"),
    "run `npm run build:mcp-app-plugin`");
});

test("bundled server runs from a copy without node_modules", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-plugin-"));
  const client = new Client({ name: "test", version: "0.0.0" });
  try {
    fs.cpSync(pluginDir, path.join(dir, "gecho"), { recursive: true });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [path.join(dir, "gecho", "server", "mcp-app.cjs"), "--stdio"],
      cwd: dir,
      env: { ...process.env, GECHO_BRIDGE_URL: "http://127.0.0.1:9" }, // 不启动 Bridge
    }));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), toolNames);
    const { contents } = await client.readResource({ uri: "ui://gecho/workbench.html" });
    assert.match(contents[0].text, /tiktok_search/);
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("DeepSeek Harness bundle spawns its bundled server over stdio", async () => {
  const pkg = readJson("plugins", "dsh-gecho", "package.json");
  assert.equal(pkg.dsh.bundle.patch, "./cordis.patch.yml");
  const patch = read("plugins", "dsh-gecho", "cordis.patch.yml");
  assert.match(patch, /name: '@deepseek-ai\/dsh-mcp-client'/);
  assert.match(patch, /serverName: gecho/);
  assert.match(patch, /transport: stdio/);
  assert.match(patch, /args: !!js ctx\.gecho\.args/);

  const { SERVER_PATH, GECHO_SERVICE } = await import(path.join(root, "plugins", "dsh-gecho", "lib", "index.js"));
  assert.equal(GECHO_SERVICE, "gecho");
  assert.equal(SERVER_PATH, path.join(root, "plugins", "dsh-gecho", "server", "mcp-app.cjs"));
  assert.ok(fs.existsSync(SERVER_PATH));
  assert.equal(read("plugins", "dsh-gecho", "server", "workbench.html"), read("src", "ui", "workbench.html"));
});

test("DeepSeek Harness bundle serves the shared skill", async () => {
  const { SKILLS_DIR, apply } = await import(path.join(root, "plugins", "dsh-gecho", "lib", "index.js"));
  let service;
  apply({ logger: {}, provide: (_name, value) => { service = value; }, inject() {} });
  assert.equal(service.skillsDir, SKILLS_DIR);
  assert.equal(fs.readFileSync(path.join(SKILLS_DIR, "gecho", "SKILL.md"), "utf8"), read("plugins", "gecho", "skills", "gecho", "SKILL.md"),
    "run `npm run build:mcp-app-plugin`");
  assert.ok(readJson("plugins", "dsh-gecho", "package.json").files.includes("skills/"));
  const patch = read("plugins", "dsh-gecho", "cordis.patch.yml");
  assert.match(patch, /name: '@deepseek-ai\/dsh-skill-filesystem'/);
  assert.match(patch, /includeDefaultRoots: false/);
  assert.match(patch, /customSkillDirs: !!js '\[ctx\.gecho\.skillsDir\]'/);
});

test("DeepSeek Harness panel backend serves the view and runs tools behind the connection gate", async () => {
  process.env.GECHO_BRIDGE_URL = "http://127.0.0.1:9"; // nothing listens: Bridge reported offline
  const { apply } = await import(path.join(root, "plugins", "dsh-gecho", "lib", "index.js"));
  const { Readable } = require("node:stream");

  function setup(connection) {
    let handler;
    const registry = {
      logger: {},
      provide() {},
      get: (name) => (name === "connection" ? connection : undefined),
      inject: (_deps, fn) => fn({
        get: registry.get,
        effect: (fn2) => fn2(),
        webServer: { register: (options) => { handler = options.handler; return () => {}; } },
      }),
    };
    apply(registry);
    return async (method, url, body, peer) => {
      const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url, headers: {} });
      const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(data) { this.body = data; this.headersSent = true; } };
      await handler(req, res, peer);
      return res;
    };
  }

  const allowed = setup({ requestRejection: () => 0 });
  const view = await allowed("GET", "/gecho/view");
  assert.equal(view.statusCode, 200);
  assert.match(view.headers["content-type"], /text\/html/);
  assert.match(view.body, /tiktok_search/);

  const call = await allowed("POST", "/gecho/tools/call", { name: "open_gecho", arguments: {} });
  assert.equal(call.statusCode, 200);
  assert.equal(JSON.parse(call.body).structuredContent.bridge.online, false);

  const unknown = await allowed("POST", "/gecho/tools/call", { name: "rm_rf", arguments: {} });
  assert.equal(unknown.statusCode, 400);

  const denied = await setup({ requestRejection: () => 401 })("GET", "/gecho/view");
  assert.equal(denied.statusCode, 401);
  const noGate = await setup(undefined)("GET", "/gecho/view");
  assert.equal(noGate.statusCode, 403);
  // DSH 0.3+：connection 没有 requestRejection，由 webServer 鉴权后传入 peer。
  const current = setup({});
  assert.equal((await current("GET", "/gecho/view", undefined, { principal: {} })).statusCode, 200);
  assert.equal((await current("GET", "/gecho/view")).statusCode, 403);
  delete process.env.GECHO_BRIDGE_URL;
});

test("DeepSeek Harness client half is a loadable module that registers the sidebar panel", () => {
  const pkg = readJson("plugins", "dsh-gecho", "package.json");
  assert.equal(pkg.exports["./client"], "./dist/client.js");
  assert.equal(pkg.dsh.client.platform, "web");

  const registered = [];
  const React = { createElement: (...args) => args, useRef: () => ({}), useState: (v) => [v, () => {}], useEffect: () => {} };
  let loaded;
  const sandbox = { window: { __ModuleLoader__: { load: (entry) => { loaded = entry; } } } };
  new Function("window", read("plugins", "dsh-gecho", "dist", "client.js"))(sandbox.window);
  assert.equal(loaded.id, "dsh-gecho");
  const mod = loaded.factory(() => React);
  assert.deepEqual(mod.inject, ["slots"]);

  const ctx = {
    slots: { inject: (_slot, fn) => fn(), register: (entry) => { registered.push(entry); return () => {}; } },
    effect: (fn) => fn(),
  };
  mod.apply(ctx);
  assert.deepEqual(registered.map((entry) => entry.name), ["main", "sidebar.panellist"]);
  assert.equal(registered[1].label(), "Gecho");
});

test("DeepSeek Harness does not list the page-only tools", async () => {
  const client = new Client({ name: "dsh-mcp-client", version: "0.0.1" });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [path.join(root, "plugins", "dsh-gecho", "server", "mcp-app.cjs"), "--stdio"],
      env: { ...process.env, GECHO_BRIDGE_URL: "http://127.0.0.1:9" },
    }));
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.deepEqual(names, listTools({ pages: false }).map((tool) => tool.name));
    assert.ok(!names.includes("save_selection"));
    const opened = await client.callTool({ name: "open_gecho", arguments: {} });
    assert.ok(opened.structuredContent, "programmatic callers still get the data");
  } finally {
    await client.close();
  }
});

test("DeepSeek Harness panel turns a page message into a conversation draft", async () => {
  const frame = { sent: [], postMessage(message) { this.sent.push(message); } };
  let onMessage;
  const React = {
    createElement: (type, props) => (typeof type === "function" ? type(props) : { type, props }),
    useRef: () => ({ current: { contentWindow: frame } }),
    useState: () => ["<html>", () => {}],
    useEffect: (effect) => { effect(); },
  };
  let loaded;
  const window = { __ModuleLoader__: { load: (entry) => { loaded = entry; } }, addEventListener: (_type, fn) => { onMessage = fn; } };
  new Function("window", "fetch", read("plugins", "dsh-gecho", "dist", "client.js"))(window, async () => ({ ok: true, text: async () => "" }));

  async function sendMessage(uiWorkspace) {
    let Panel;
    loaded.factory(() => React).apply({
      get: (name) => (name === "uiWorkspace" ? uiWorkspace : undefined),
      slots: { inject: (_slot, fn) => fn(), register: (entry, component) => { if (entry.name === "main") Panel = component; return () => {}; } },
      effect: (fn) => fn(),
    });
    Panel();
    await onMessage({ source: frame, data: { jsonrpc: "2.0", id: 1, method: "ui/message", params: { role: "user", content: [{ type: "text", text: "分析勾选" }] } } });
    return frame.sent.pop();
  }

  const calls = [];
  assert.deepEqual((await sendMessage({ startSession: (...args) => calls.push(args) })).result, {});
  assert.deepEqual(calls, [[undefined, { prompt: "分析勾选", whenDraftExists: "append" }]]);
  assert.ok((await sendMessage(undefined)).error, "the page falls back to telling the user what to say");
});
