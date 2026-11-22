"use strict";

const { readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { join } = require("node:path");
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} = require("@modelcontextprotocol/sdk/types.js");
const bridge = require("./bridge-client");

const uri = "ui://gecho/workbench.html";
const mimeType = "text/html;profile=mcp-app";
const html = readFileSync(join(__dirname, "workbench.html"), "utf8");

const DEFAULT_RESULT_LIMIT = 20;
const MAX_RESULT_LIMIT = 50;
const MAX_QUERY_LENGTH = 100;

const uiMeta = {
  ui: { resourceUri: uri },
  // 全局侧栏入口只挂在打开工作台的工具上；搜索工具在对话里按需出现。
};
const displayModes = { availableDisplayModes: ["inline", "fullscreen"] };

const tools = [
  {
    name: "open_gecho",
    title: "打开 Gecho",
    description: "打开 Gecho 工作台：查看本机 Bridge 与浏览器扩展的连接状态，并可在界面里发起 TikTok 搜索。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    _meta: { ...uiMeta, "openai/ui": { entrypoints: [{ type: "global" }] } },
  },
  {
    name: "gecho_tiktok_search",
    title: "TikTok 搜索",
    description: "通过用户本机浏览器在 TikTok 搜索关键词，返回视频列表（标题、作者、点赞、评论、播放）。需要 Gecho 浏览器扩展已连接。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: MAX_QUERY_LENGTH, description: "搜索关键词，例如 'portable blender'" },
        resultLimit: {
          type: "integer", minimum: 1, maximum: MAX_RESULT_LIMIT, default: DEFAULT_RESULT_LIMIT,
          description: "期望返回的视频条数",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false },
    _meta: uiMeta,
  },
];

function fail(message) {
  return { content: [{ type: "text", text: `❌ ${message}` }], isError: true };
}

function parseSearchArgs(args) {
  const query = typeof args?.query === "string" ? args.query.trim() : "";
  if (!query) return { error: "query 不能为空。" };
  if (query.length > MAX_QUERY_LENGTH) return { error: `query 不能超过 ${MAX_QUERY_LENGTH} 个字符。` };

  const raw = args.resultLimit ?? DEFAULT_RESULT_LIMIT;
  if (!Number.isInteger(raw) || raw < 1 || raw > MAX_RESULT_LIMIT) {
    return { error: `resultLimit 必须是 1-${MAX_RESULT_LIMIT} 的整数。` };
  }
  return { query, resultLimit: raw };
}

function formatItemLine(item, index) {
  const title = item.title.replace(/\s+/g, " ").slice(0, 60);
  return `${index + 1}. @${item.author || "?"} 赞${item.likeCount} 评${item.commentCount} 播${item.playCount} ${title}`;
}

async function callTool(name, args) {
  if (name === "open_gecho") {
    const status = await bridge.getBridgeStatus();
    const text = !status.online
      ? "Gecho 工作台已打开，但本机 Bridge 未运行。"
      : status.extensionConnected
        ? `Gecho 工作台已打开，浏览器扩展已连接（${status.browser || "未知浏览器"}）。`
        : "Gecho 工作台已打开，Bridge 已运行，但浏览器扩展尚未连接。";
    return { content: [{ type: "text", text }], structuredContent: { kind: "status", bridge: status } };
  }

  if (name === "gecho_tiktok_search") {
    const parsed = parseSearchArgs(args);
    if (parsed.error) return fail(parsed.error);
    try {
      const result = await bridge.searchTikTok(parsed);
      const partial = result.meta?.status === "partial"
        ? `（部分结果${result.meta.reason ? `：${result.meta.reason}` : ""}）` : "";
      const lines = result.items.slice(0, 10).map(formatItemLine).join("\n");
      return {
        content: [{
          type: "text",
          text: `TikTok「${parsed.query}」共 ${result.items.length} 条${partial}。${result.savePath ? `\n完整数据：${result.savePath}` : ""}\n${lines}`,
        }],
        structuredContent: { kind: "search", query: parsed.query, ...result },
      };
    } catch (error) {
      return fail(error.message);
    }
  }

  return fail(`未知工具：${name}`);
}

function createMcpServer() {
  const mcp = new Server(
    { name: "gecho-mcp-app", version: "0.2.0" },
    { capabilities: { tools: {}, resources: {} } },
  );

  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  mcp.setRequestHandler(CallToolRequestSchema, async (request) =>
    callTool(request.params.name, request.params.arguments ?? {}));

  mcp.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{
      uri, name: "Gecho 工作台", mimeType,
      _meta: { "openai/ui": displayModes },
    }],
  }));
  mcp.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== uri) throw new Error(`未知资源：${request.params.uri}`);
    return {
      contents: [{
        uri, mimeType, text: html,
        // 页面不直接联网：所有数据都经 tools/call 回到本服务，所以不声明 csp。
        _meta: { ui: { prefersBorder: true }, "openai/ui": displayModes },
      }],
    };
  });

  return mcp;
}

function createHttpServer() {
  return createServer(async (req, res) => {
    if (req.url !== "/mcp") {
      res.writeHead(404).end();
      return;
    }
    // 该服务会驱动用户浏览器采集：拒绝一切带 Origin 的请求，防止网页（含 DNS rebinding）
    // 通过用户本机访问它。MCP 客户端、隧道的服务端转发都不会带 Origin。
    if (req.headers.origin) {
      res.writeHead(403).end();
      return;
    }

    const mcp = createMcpServer();
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    res.once("close", () => {
      void mcp.close().catch(console.error);
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      if (!res.writableEnded) res.end();
    }
  });
}

// stdio 模式：由宿主（Codex、Claude Desktop）直接拉起，无需手动启动服务和开放端口。
async function runStdio() {
  await createMcpServer().connect(new StdioServerTransport());
}

if (require.main === module && process.argv.includes("--stdio")) {
  runStdio().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (require.main === module) {
  const http = createHttpServer();
  const port = Number(process.env.GECHO_MCP_APP_PORT ?? 18794);
  http.listen(port, "127.0.0.1", () => {
    console.log(`Gecho MCP App: http://127.0.0.1:${http.address().port}/mcp`);
  });
}

// callTool 供同进程的适配层（如 DeepSeek Harness 面板）直接调用，行为与 MCP 工具调用一致。
module.exports = { createHttpServer, createMcpServer, callTool };
