const assert = require("node:assert/strict");
const http = require("node:http");
const { after, before, test } = require("node:test");
const { InMemoryTransport } = require("@modelcontextprotocol/sdk/inMemory.js");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { createHttpServer, createMcpServer } = require("../src/mcp/server");

let fakeBridge;
let appServer;
let appUrl;
let bridgeBehavior;
let statusBehavior;
let authBehavior = () => ({ status: 200, payload: { success: true, data: { loggedIn: true, avatarUrl: "https://img.example/a.png" } } });
let extensionConnected = true;
const searchRequests = [];
const asyncRequests = [];

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

before(async () => {
  fakeBridge = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET" && req.url === "/ping") {
        return res.end(JSON.stringify({
          status: "ok", extensionConnected, lastConnectedBrowser: "chrome", packageVersion: "1.1.38",
        }));
      }
      if (req.method === "POST" && req.url === "/search" && JSON.parse(body).action === "get_auth_state") {
        const { status, payload } = authBehavior();
        res.statusCode = status;
        return res.end(JSON.stringify(payload));
      }
      if (req.method === "POST" && req.url === "/search") {
        searchRequests.push(JSON.parse(body));
        const { status, payload } = bridgeBehavior();
        res.statusCode = status;
        return res.end(JSON.stringify(payload));
      }
      if (req.method === "POST" && req.url === "/async-action") {
        asyncRequests.push(JSON.parse(body));
        const { status, payload } = bridgeBehavior();
        res.statusCode = status;
        return res.end(JSON.stringify(payload));
      }
      if (req.method === "GET" && req.url.startsWith("/async-status")) {
        const { status, payload } = statusBehavior(new URL(req.url, "http://x").searchParams.get("jobId"));
        res.statusCode = status;
        return res.end(JSON.stringify(payload));
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  process.env.GECHO_BRIDGE_URL = `http://127.0.0.1:${await listen(fakeBridge)}`;

  appServer = createHttpServer();
  appUrl = new URL(`http://127.0.0.1:${await listen(appServer)}/mcp`);
});

after(() => {
  fakeBridge.close();
  appServer.close();
  delete process.env.GECHO_BRIDGE_URL;
});

async function withClient(fn) {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(appUrl));
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

test("serves the workbench page and attaches it to the tools that need it", async () => {
  await withClient(async (client) => {
    const { tools } = await client.listTools();
    const withPage = tools.filter((tool) => tool._meta?.ui?.resourceUri === "ui://gecho/workbench.html").map((tool) => tool.name);
    assert.deepEqual(withPage.sort(), [
      "open_gecho", "gecho_login", "gecho_auth_status", "tiktok_insight", "create_monitor", "list_monitors",
      "tiktok_search", "tiktok_influencer", "tiktok_shop_search", "x_search", "youtube_shorts_search", "facebook_reels_search",
      "amazon_search", "amazon_reviews", "ecommerce_search", "ecommerce_reviews", "community_collect", "market_discovery"
    ].sort());
    assert.deepEqual(tools.find((tool) => tool.name === "gecho_auth_status")._meta.ui.visibility, ["app"]);

    const { resources } = await client.listResources();
    assert.equal(resources[0].uri, "ui://gecho/workbench.html");
    const { contents } = await client.readResource({ uri: "ui://gecho/workbench.html" });
    assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
    assert.ok(contents[0]._meta.ui.csp.resourceDomains.every((domain) => /^https:\/\/[a-z0-9*.-]+$/.test(domain)));
    assert.ok(contents[0]._meta.ui.csp.resourceDomains.includes("https://frontend-chrome-tiktok-bucket.tos-cn-beijing.volces.com"), "the default avatar loads");
    assert.equal(contents[0]._meta.ui.csp.connectDomains, undefined, "the page cannot send requests");
    // 页面调用的工具都必须存在。
    const called = [...contents[0].text.matchAll(/(?:name: |tool: |(?:callTool|runTool)\()"([a-z_]+)"/g)].map((match) => match[1]);
    assert.ok(["tiktok_search", "check_insight_status", "get_result", "save_selection"].every((name) => called.includes(name)));
    for (const name of called) assert.ok(tools.some((tool) => tool.name === name), name);
  });
});

async function withHost(clientInfo, capabilities, fn) {
  const client = new Client(clientInfo, { capabilities });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer().connect(serverSide);
  await client.connect(clientSide);
  try { return await fn(client); } finally { await client.close(); }
}

test("text-only hosts get the full text without page data; declared UI support wins", async () => {
  bridgeBehavior = () => ({ status: 200, payload: { success: true, savePath: "/tmp/a.json", data: [{ id: 1, title: "A", music: "song" }] } });
  const search = (client) => client.callTool({ name: "tiktok_search", arguments: { query: "x" } });
  await withHost({ name: "claude-code", version: "2" }, {}, async (client) => {
    const { tools } = await client.listTools();
    assert.equal(tools.some(({ name }) => name === "gecho_auth_status"), false);
    const result = await search(client);
    assert.equal(result.structuredContent, undefined);
    assert.match(result.content[0].text, /"music": "song"/);
    assert.match(result.content[0].text, /\/tmp\/a\.json/);
  });
  await withHost({ name: "claude-code", version: "3" }, { extensions: { "io.modelcontextprotocol/ui": {} } }, async (client) => {
    assert.equal((await search(client)).structuredContent.kind, "collection");
  });
});

test("open_gecho reports Bridge and extension status", async () => {
  await withClient(async (client) => {
    const result = await client.callTool({ name: "open_gecho", arguments: {} });
    assert.equal(result.structuredContent.kind, "status");
    assert.deepEqual(result.structuredContent.bridge, {
      online: true, extensionConnected: true, browser: "chrome", version: "1.1.38",
    });
    assert.equal(result.structuredContent.auth.state, "logged_in");
    assert.match(result.content[0].text, /已登录/);
  });
});

test("tiktok_search forwards to Bridge and keeps only safe fields", async () => {
  searchRequests.length = 0;
  bridgeBehavior = () => ({
    status: 200,
    payload: {
      success: true,
      savePath: "/tmp/tiktok_search_x_results.json",
      meta: { status: "partial", reason: "time_budget" },
      data: [
        { id: 1, title: "A", author: "u", likeCount: "7", videoUrl: "javascript:alert(1)", secret: "x" },
        { id: 2, title: "B", author: "v", likeCount: 3, videoUrl: "https://www.tiktok.com/@v/video/2" },
        { id: 3, title: "C" },
      ],
    },
  });

  await withClient(async (client) => {
    const result = await client.callTool({
      name: "tiktok_search", arguments: { query: "charger", targetCount: 2 },
    });
    assert.notEqual(result.isError, true);
    assert.deepEqual(searchRequests, [{ action: "tiktok_search", query: "charger", targetCount: 2 }]);

    const data = result.structuredContent;
    assert.equal(data.kind, "collection");
    assert.equal(data.items.length, 3);
    assert.equal(data.items[2].metrics.likes, null, "missing counts stay empty");
    assert.equal(data.total, 3);
    assert.equal(data.items[0].metrics.likes, 7);
    assert.equal(data.items[0].url, "", "non-http(s) links must be dropped");
    assert.equal("secret" in data.items[0], false);
    assert.equal(data.items[1].url, "https://www.tiktok.com/@v/video/2");
    assert.deepEqual(data.meta, { status: "partial", reason: "time_budget" });
    assert.match(result.content[0].text, /partial \(time_budget\)/);
  });
});

test("tiktok_search validates arguments before calling Bridge", async () => {
  searchRequests.length = 0;
  await withClient(async (client) => {
    for (const args of [{ query: "  " }, { query: "x", targetCount: 0 }, { query: "x", targetCount: 1001 }, { query: "x", targetCount: 1.5 }]) {
      const result = await client.callTool({ name: "tiktok_search", arguments: args });
      assert.equal(result.isError, true, JSON.stringify(args));
    }
  });
  assert.equal(searchRequests.length, 0);
});

test("tiktok_search surfaces Bridge errors", async () => {
  bridgeBehavior = () => ({ status: 503, payload: { error: "Chrome extension is not connected" } });
  await withClient(async (client) => {
    const result = await client.callTool({ name: "tiktok_search", arguments: { query: "x" } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /extension is not connected/);
  });
});

test("rejects browser-originated requests", async () => {
  const status = await new Promise((resolve, reject) => {
    const req = http.request(appUrl, { method: "POST", headers: { Origin: "http://evil.example", "Content-Type": "application/json" } },
      (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject);
    req.end("{}");
  });
  assert.equal(status, 403);
});

test("tiktok_insight starts an async Bridge job and returns the jobId", async () => {
  asyncRequests.length = 0;
  bridgeBehavior = () => ({ status: 200, payload: { success: true, jobId: "job-1-1", savePath: "/tmp/x.json" } });
  await withClient(async (client) => {
    const result = await client.callTool({ name: "tiktok_insight", arguments: { query: "户外野餐垫" } });
    assert.notEqual(result.isError, true);
    assert.deepEqual(asyncRequests, [{ action: "tiktok_insight", query: "户外野餐垫" }]);
    assert.deepEqual(result.structuredContent, { kind: "insight_job", jobId: "job-1-1", query: "户外野餐垫" });
    assert.match(result.content[0].text, /job-1-1/);
    assert.match(result.content[0].text, /check_insight_status/);

    const bad = await client.callTool({ name: "tiktok_insight", arguments: { query: " " } });
    assert.equal(bad.isError, true);
  });
  assert.equal(asyncRequests.length, 1, "invalid input must not reach Bridge");
});

test("check_insight_status reports running, completed (trimmed clusters) and errors", async () => {
  await withClient(async (client) => {
    statusBehavior = () => ({ status: 200, payload: { status: "running", stage: "awaiting_extension_result", startTime: Date.now() - 5000 } });
    const running = await client.callTool({ name: "check_insight_status", arguments: { jobId: "job-1-1" } });
    assert.notEqual(running.isError, true);
    assert.equal(running.structuredContent.status, "running");
    assert.match(running.content[0].text, /仍在执行中/);

    statusBehavior = () => ({
      status: 200,
      payload: {
        status: "completed", query: "charger", savePath: "/tmp/i.json",
        data: [{
          product_name_cn: "快充头", demand_desc_cn: "用户想要更快的充电", secret: "x",
          demand_keywords_cn: [{ keyword_cn: "快充", hot: 9, video_evidence: [{ huge: true }] }],
          video_list: [{ title: "T", like: "5", video_url: "javascript:1" }, { title: "U", like: 2, video_url: "https://www.tiktok.com/@a/video/1" }],
          amazon_stats: { total_results: 10, avg_product_price: 19.9, avg_product_sold_count: 3 },
          taobao_stats: { total_results: 0 },
        }],
      },
    });
    const done = await client.callTool({ name: "check_insight_status", arguments: { jobId: "job-1-1" } });
    const data = done.structuredContent;
    assert.equal(data.status, "completed");
    assert.equal(data.totalClusters, 1);
    const cluster = data.clusters[0];
    assert.equal(cluster.productName, "快充头");
    assert.deepEqual(cluster.keywords, [{ keyword: "快充", hot: 9 }]);
    assert.equal(cluster.videos[0].likeCount, 5);
    assert.equal(cluster.videos[0].videoUrl, "", "non-http(s) links must be dropped");
    assert.deepEqual(Object.keys(cluster.markets), ["amazon"], "empty markets are omitted");
    assert.equal("secret" in cluster, false);
    assert.match(done.content[0].text, /\/tmp\/i\.json/);
    assert.match(done.content[0].text, /快充头/);

    statusBehavior = () => ({ status: 200, payload: { status: "error", error: "Sign in to Gecho before collecting TikTok video detail data." } });
    const login = await client.callTool({ name: "check_insight_status", arguments: { jobId: "job-1-1" } });
    assert.equal(login.isError, true);
    assert.equal(login.structuredContent.loginRequired, true);
    assert.match(login.content[0].text, /Sign in to Gecho/);

    statusBehavior = () => ({ status: 404, payload: { error: "Job not found" } });
    const missing = await client.callTool({ name: "check_insight_status", arguments: { jobId: "nope" } });
    assert.equal(missing.isError, true);

    const invalid = await client.callTool({ name: "check_insight_status", arguments: { jobId: "" } });
    assert.equal(invalid.isError, true);
  });
});

test("auth tools report login state; avatar must be https", async () => {
  await withClient(async (client) => {
    const ok = await client.callTool({ name: "gecho_auth_status", arguments: {} });
    assert.equal(ok.structuredContent.state, "logged_in");
    assert.equal(ok.structuredContent.avatarUrl, "https://img.example/a.png");

    authBehavior = () => ({ status: 200, payload: { data: { loggedIn: true, avatarUrl: "javascript:1" } } });
    assert.equal((await client.callTool({ name: "gecho_auth_status", arguments: {} })).structuredContent.avatarUrl, "");

    authBehavior = () => ({ status: 200, payload: { data: { loggedIn: false } } });
    const out = await client.callTool({ name: "gecho_login", arguments: {} });
    assert.equal(out.structuredContent.state, "logged_out");
    assert.equal(out.structuredContent.loginRequested, true);
    assert.match(out.content[0].text, /https:\/\/gecho\.ai/);

    authBehavior = () => ({ status: 500, payload: { error: "Unsupported bridge action: get_auth_state" } });
    assert.equal((await client.callTool({ name: "gecho_auth_status", arguments: {} })).structuredContent.state, "unsupported");

    extensionConnected = false;
    assert.equal((await client.callTool({ name: "gecho_auth_status", arguments: {} })).structuredContent.state, "offline");
    extensionConnected = true;
  });
});

test("only tools that need an account are blocked, and only when logged out", async () => {
  searchRequests.length = 0;
  asyncRequests.length = 0;
  bridgeBehavior = () => ({ status: 200, payload: { success: true, jobId: "job-2", data: [] } });
  await withClient(async (client) => {
    authBehavior = () => ({ status: 200, payload: { data: { loggedIn: false } } });
    for (const call of [
      { name: "tiktok_insight", arguments: { query: "x" } },
      { name: "tiktok_video", arguments: { url: "https://www.tiktok.com/@a/video/1" } },
      { name: "tiktok_product", arguments: { product_url: "1" } },
    ]) {
      const result = await client.callTool(call);
      assert.equal(result.isError, true, call.name);
      assert.equal(result.structuredContent.loginRequired, true);
      assert.match(result.content[0].text, /未登录/);
    }
    assert.equal(searchRequests.length + asyncRequests.length, 0, "must not reach the collection pipeline");
    await client.callTool({ name: "tiktok_search", arguments: { query: "x" } });
    assert.equal(searchRequests.length, 1, "the extension searches without an account");

    authBehavior = () => ({ status: 500, payload: { error: "Unsupported bridge action: get_auth_state" } });
    const insight = await client.callTool({ name: "tiktok_insight", arguments: { query: "x" } });
    assert.notEqual(insight.isError, true, "unknown state (old extension) must not block");
  });
  authBehavior = () => ({ status: 200, payload: { success: true, data: { loggedIn: true } } });
});
