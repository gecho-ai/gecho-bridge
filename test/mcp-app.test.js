const assert = require("node:assert/strict");
const http = require("node:http");
const { after, before, test } = require("node:test");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { createHttpServer } = require("../mcp-app/server");

let fakeBridge;
let appServer;
let appUrl;
let bridgeBehavior;
const searchRequests = [];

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
          status: "ok", extensionConnected: true, lastConnectedBrowser: "chrome", packageVersion: "1.1.38",
        }));
      }
      if (req.method === "POST" && req.url === "/search") {
        searchRequests.push(JSON.parse(body));
        const { status, payload } = bridgeBehavior();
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

test("exposes the workbench UI resource and both tools", async () => {
  await withClient(async (client) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ["open_gecho", "gecho_tiktok_search"]);
    for (const tool of tools) assert.equal(tool._meta.ui.resourceUri, "ui://gecho/workbench.html");

    const { resources } = await client.listResources();
    assert.equal(resources[0].uri, "ui://gecho/workbench.html");
    const { contents } = await client.readResource({ uri: "ui://gecho/workbench.html" });
    assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
    assert.match(contents[0].text, /gecho_tiktok_search/);
  });
});

test("open_gecho reports Bridge and extension status", async () => {
  await withClient(async (client) => {
    const result = await client.callTool({ name: "open_gecho", arguments: {} });
    assert.equal(result.structuredContent.kind, "status");
    assert.deepEqual(result.structuredContent.bridge, {
      online: true, extensionConnected: true, browser: "chrome", version: "1.1.38",
    });
  });
});

test("gecho_tiktok_search forwards to Bridge and keeps only safe fields", async () => {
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
      name: "gecho_tiktok_search", arguments: { query: " charger ", resultLimit: 2 },
    });
    assert.notEqual(result.isError, true);
    assert.deepEqual(searchRequests, [{ action: "tiktok_search", query: "charger", targetCount: 2 }]);

    const data = result.structuredContent;
    assert.equal(data.kind, "search");
    assert.equal(data.items.length, 2);
    assert.equal(data.total, 3);
    assert.equal(data.items[0].likeCount, 7);
    assert.equal(data.items[0].videoUrl, "", "non-http(s) links must be dropped");
    assert.equal("secret" in data.items[0], false);
    assert.equal(data.items[1].videoUrl, "https://www.tiktok.com/@v/video/2");
    assert.deepEqual(data.meta, { status: "partial", reason: "time_budget" });
    assert.match(result.content[0].text, /部分结果：time_budget/);
  });
});

test("gecho_tiktok_search validates arguments before calling Bridge", async () => {
  searchRequests.length = 0;
  await withClient(async (client) => {
    for (const args of [{ query: "  " }, { query: "x", resultLimit: 0 }, { query: "x", resultLimit: 51 }, { query: "x", resultLimit: 1.5 }]) {
      const result = await client.callTool({ name: "gecho_tiktok_search", arguments: args });
      assert.equal(result.isError, true, JSON.stringify(args));
    }
  });
  assert.equal(searchRequests.length, 0);
});

test("gecho_tiktok_search surfaces Bridge errors", async () => {
  bridgeBehavior = () => ({ status: 503, payload: { error: "Chrome extension is not connected" } });
  await withClient(async (client) => {
    const result = await client.callTool({ name: "gecho_tiktok_search", arguments: { query: "x" } });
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
