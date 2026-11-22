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
const MAX_JOB_ID_LENGTH = 100;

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
  {
    name: "gecho_tiktok_insight",
    title: "TikTok 洞察",
    description: "对关键词做 TikTok 商机洞察（需求簇、热词、代表视频、各平台价格）。耗时数分钟，需要 Gecho 浏览器扩展已连接并已登录：调用后立即返回 jobId，再用 gecho_insight_status 轮询直到完成。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: MAX_QUERY_LENGTH, description: "要洞察的关键词，例如 '户外野餐垫'" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false },
    _meta: uiMeta,
  },
  {
    name: "gecho_insight_status",
    title: "查询洞察进度",
    description: "按 jobId 查询 gecho_tiktok_insight 的进度与结果。状态为 running 时，等待 20-30 秒再查询；completed 时返回需求簇摘要。",
    inputSchema: {
      type: "object",
      properties: {
        jobId: { type: "string", minLength: 1, maxLength: MAX_JOB_ID_LENGTH, description: "gecho_tiktok_insight 返回的 jobId" },
      },
      required: ["jobId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    _meta: uiMeta,
  },
];

tools.push(
  {
    name: "gecho_auth_status",
    title: "查询登录状态",
    description: "查询 Gecho 账号是否已在浏览器扩展中登录（登录在 Gecho 官网完成，扩展自动同步）。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    _meta: uiMeta,
  },
  {
    name: "gecho_login",
    title: "登录 Gecho",
    description: "返回 Gecho 官网登录地址：请用户在浏览器打开并完成登录（Google 或微信），登录后扩展会自动同步，再用 gecho_auth_status 确认。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    _meta: uiMeta,
  },
);

const toolNames = tools.map((tool) => tool.name);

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

function parseQuery(args) {
  const query = typeof args?.query === "string" ? args.query.trim() : "";
  if (!query) return { error: "query 不能为空。" };
  if (query.length > MAX_QUERY_LENGTH) return { error: `query 不能超过 ${MAX_QUERY_LENGTH} 个字符。` };
  return { query };
}

function authSummary(auth) {
  switch (auth.state) {
    case "logged_in": return "Gecho 账号已登录。";
    case "logged_out": return "Gecho 账号未登录（采集和洞察需要登录，请使用 gecho_login）。";
    case "unsupported": return "无法查询登录状态（扩展版本较旧，请更新扩展）。";
    default: return "登录状态未知。";
  }
}

// 采集类工具要求扩展已登录。已确认未登录时直接拦下，免得白白拉起浏览器；
// 状态未知（旧扩展、查询失败）则放行，真正失败时再提示登录。
async function loginBlock(what) {
  const auth = await bridge.getAuthState();
  if (auth.state !== "logged_out") return null;
  return {
    content: [{ type: "text", text: `❌ Gecho 账号未登录，无法${what}。请先登录：${auth.loginUrl}（登录后用 gecho_auth_status 确认）。` }],
    structuredContent: { kind: "auth", ...auth, loginRequired: true },
    isError: true,
  };
}

function formatInsightText(insight) {
  if (insight.status === "running") {
    return `洞察进行中（阶段 ${insight.stage || "排队"}，已 ${insight.elapsedSec} 秒）。请等待 20-30 秒后用 gecho_insight_status 再次查询，jobId=${insight.jobId}`;
  }
  if (insight.status === "error") {
    return insight.loginRequired
      ? `洞察失败：Gecho 浏览器扩展未登录。请在扩展里登录 Gecho 后重新发起。（${insight.error}）`
      : `洞察失败：${insight.error}`;
  }
  const lines = insight.clusters.map((c, i) => {
    const keywords = c.keywords.slice(0, 4).map((k) => k.keyword).join("、");
    return `${i + 1}. ${c.productName || "（未命名）"}：${c.demand.slice(0, 80)}${keywords ? `｜热词 ${keywords}` : ""}`;
  });
  return `洞察完成：「${insight.query}」共 ${insight.totalClusters} 个需求簇。${insight.savePath ? `\n完整数据：${insight.savePath}` : ""}\n${lines.join("\n")}`;
}

async function callTool(name, args) {
  if (name === "open_gecho") {
    const status = await bridge.getBridgeStatus();
    const auth = await bridge.getAuthState();
    const text = !status.online
      ? "Gecho 工作台已打开，但本机 Bridge 未运行。"
      : status.extensionConnected
        ? `Gecho 工作台已打开，浏览器扩展已连接（${status.browser || "未知浏览器"}），${authSummary(auth)}`
        : "Gecho 工作台已打开，Bridge 已运行，但浏览器扩展尚未连接。";
    return { content: [{ type: "text", text }], structuredContent: { kind: "status", bridge: status, auth } };
  }

  if (name === "gecho_tiktok_search") {
    const parsed = parseSearchArgs(args);
    if (parsed.error) return fail(parsed.error);
    const blocked = await loginBlock("搜索");
    if (blocked) return blocked;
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

  if (name === "gecho_auth_status") {
    const auth = await bridge.getAuthState();
    return {
      content: [{ type: "text", text: `${authSummary(auth)}${auth.state === "logged_out" ? `登录地址：${auth.loginUrl}` : ""}` }],
      structuredContent: { kind: "auth", ...auth },
    };
  }

  if (name === "gecho_login") {
    const auth = await bridge.getAuthState();
    if (auth.state === "logged_in") {
      return { content: [{ type: "text", text: "Gecho 账号已登录，无需重复登录。" }], structuredContent: { kind: "auth", ...auth } };
    }
    return {
      content: [{
        type: "text",
        text: `请在浏览器打开 ${auth.loginUrl} 并登录 Gecho（Google 或微信扫码）。登录后浏览器扩展会自动同步，之后用 gecho_auth_status 确认。`,
      }],
      structuredContent: { kind: "auth", ...auth, loginRequested: true },
    };
  }

  if (name === "gecho_tiktok_insight") {
    const parsed = parseQuery(args);
    if (parsed.error) return fail(parsed.error);
    // 已确认未登录时直接拦下，免得白白拉起浏览器；状态未知（旧扩展）则照常发起，失败后再提示。
    const blocked = await loginBlock("洞察");
    if (blocked) return blocked;
    try {
      const { jobId } = await bridge.startInsight(parsed);
      return {
        content: [{
          type: "text",
          text: `洞察任务已启动：「${parsed.query}」，jobId=${jobId}。通常需要数分钟，请每隔 20-30 秒用 gecho_insight_status 查询。`,
        }],
        structuredContent: { kind: "insight_job", jobId, query: parsed.query },
      };
    } catch (error) {
      return fail(error.message);
    }
  }

  if (name === "gecho_insight_status") {
    const jobId = typeof args?.jobId === "string" ? args.jobId.trim() : "";
    if (!jobId || jobId.length > MAX_JOB_ID_LENGTH) return fail("jobId 无效。");
    try {
      const insight = await bridge.getInsightStatus(jobId);
      return {
        content: [{ type: "text", text: formatInsightText(insight) }],
        structuredContent: { kind: "insight", ...insight },
        // 失败状态仍带结构化数据，界面据此展示登录提示等；模型靠 isError 识别失败。
        ...(insight.status === "error" ? { isError: true } : {}),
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
module.exports = { createHttpServer, createMcpServer, callTool, toolNames };
