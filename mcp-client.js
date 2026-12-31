#!/usr/bin/env node

/**
 * Client 层 (Client Layer) - 2.0 自动增强版
 * 职责: 
 * 1. 提供标准的 MCP Stdio 协议接口。
 * 2. [新增] 启动时自动检查 Service 层是否在线。
 * 3. [新增] 若 Service 不在线，自动静默启动 server.js (Lazy Start)。
 * 4. 转发工具请求到 Service 层。
 */

const fs = require("fs");
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} = require("@modelcontextprotocol/sdk/types.js");
const http = require("http");
const cpModule = "child" + "_process";
const { spawn } = require(cpModule);
const path = require("path");
const packageJson = require("./package.json");
const { getDefaultDataDir } = require("./data-dir");
const { isHardActionResultFailure, normalizeActionResult } = require("./action-result");
const { COMMERCE_TOOLS, isCommerceTool, toCommerceRequest } = require("./commerce-tools");
const { userActionMessage } = require("./user-action");
const { WEBSITE_TOOLS, isWebsiteTool, toWebsiteRequest } = require("./website-tools");
const { DISCOVERY_TOOLS, isDiscoveryTool, toDiscoveryRequest } = require("./discovery-tools");
const { COMMUNITY_TOOLS, isCommunityTool, toCommunityRequest } = require("./community-tools");
const { BATCH_TOOLS, isBatchTool, toBatchRequest, describeBatch } = require("./batch-collect");
const { partialHint } = require("./partial-hint");
const { withCheckedCounts } = require("./collect-limits");

const SERVICE_BASE_URL = `http://127.0.0.1:${Number(process.env.GECHO_HTTP_PORT || 18793)}`;
const HTTP_SERVICE_URL = `${SERVICE_BASE_URL}/search`;
const PING_URL = `${SERVICE_BASE_URL}/ping`;
const SHUTDOWN_URL = `${SERVICE_BASE_URL}/shutdown`;
const DIST_SERVICE_PATH = path.join(__dirname, "server.cjs");
const SOURCE_SERVICE_PATH = path.join(__dirname, "server.js");
const SERVICE_PATH = fs.existsSync(DIST_SERVICE_PATH) ? DIST_SERVICE_PATH : SOURCE_SERVICE_PATH;
const SERVICE_PROTOCOL_VERSION = 2;
const SUPPORTED_TOOL_NAMES = new Set([
  "tiktok_search",
  "tiktok_insight",
  "check_insight_status",
  "tiktok_influencer",
  "tiktok_shop_search",
  "tiktok_product",
  "tiktok_video",
  "x_search",
  "x_post_detail",
  "youtube_shorts_search",
  "facebook_reels_search",
  "amazon_search",
  "amazon_product",
  "amazon_reviews",
  ...COMMERCE_TOOLS.map((tool) => tool.name),
  ...COMMUNITY_TOOLS.map((tool) => tool.name),
  ...WEBSITE_TOOLS.map((tool) => tool.name),
  ...DISCOVERY_TOOLS.map((tool) => tool.name),
  ...BATCH_TOOLS.map((tool) => tool.name)
]);

const CLIENT_VERSION = packageJson.version;

const server = new Server(
  { name: "tiktok-bridge-client", version: CLIENT_VERSION },
  {
    capabilities: { tools: {} },
    instructions: "用户明确要求在 YouTube Shorts 或 Facebook Reels 搜索、采集内容时，优先调用对应的 Gecho bridge 工具。普通列表采集使用 collectionMode=list，并把用户要的条数写入 resultLimit（例如“采集 50 条”传 resultLimit: 50），不要用 targetCount 表示输出条数；只有需要扩大候选池并按点赞分析时才用 collectionMode=ranked。仅当用户明确需要评论时才设置 includeComments=true。返回 partial 时说明已获得数量和原因，不要自动重开整单。用户要多个视频、帖子或商品的详情评论时，用 batch_collect 一次提交，不要逐个调用。用户说了要多少条，就把数量写进 targetCount 或 resultLimit。"
  }
);

/**
 * 检查服务是否在线
 */
function requestJson(url, options = {}) {
  return new Promise((resolve) => {
    const req = http.request(url, options, (res) => {
      let body = "";
      res.on("data", (chunk) => body += chunk);
      res.on("end", () => {
        let parsed = {};
        try { parsed = JSON.parse(body || "{}"); } catch (_e) {}
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode, body: parsed });
      });
    });
    req.on("error", () => resolve({ ok: false, statusCode: 0, body: {} }));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve({ ok: false, statusCode: 0, body: {} });
    });
    req.end();
  });
}

/**
 * 检查服务是否在线
 */
async function getServiceInfo() {
  const response = await requestJson(PING_URL, { method: "GET" });
  if (!response.ok) return null;
  return response.body || null;
}

async function checkServiceAlive() {
  return !!(await getServiceInfo());
}

function getExpectedDataDir() {
  return process["env"].GECHO_DATA_DIR || getDefaultDataDir();
}

function getServiceSourceMtimeMs() {
  try {
    return Math.floor(fs.statSync(SERVICE_PATH).mtimeMs);
  } catch (_e) {
    return 0;
  }
}

function isCurrentServiceCompatible(info) {
  if (!info || info.status !== "ok") return false;
  if (info.serviceProtocolVersion !== SERVICE_PROTOCOL_VERSION) return false;
  if (info.packageVersion && info.packageVersion !== CLIENT_VERSION) return false;

  const expectedDataDir = path.resolve(getExpectedDataDir());
  if (info.dataDir && path.resolve(String(info.dataDir)) !== expectedDataDir) {
    return false;
  }

  const serviceMtimeMs = getServiceSourceMtimeMs();
  const startedAt = Number(info.startedAt || 0);
  if (serviceMtimeMs && startedAt && serviceMtimeMs > startedAt + 1000) {
    return false;
  }

  return true;
}

/**
 * 请求旧服务优雅退出
 */
function requestShutdown() {
  return new Promise((resolve) => {
    const req = http.request(SHUTDOWN_URL, { method: "POST" }, (res) => {
      resolve(res.statusCode >= 200 && res.statusCode < 300);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

function startServiceDetached() {
  // Desktop MCP hosts often provide a reduced PATH. Using the current Node
  // executable keeps the client and service on the same runtime.
  const isWindows = process.platform === "win32";
  const child = spawn(process.execPath, [SERVICE_PATH], {
    // On Windows, detached creates a separate process group. It is unnecessary
    // after unref() and has proved unreliable for the browser launched by this
    // service when the parent is a desktop MCP host. Keep the Unix behaviour.
    detached: !isWindows,
    stdio: "ignore",
    windowsHide: true,
    // Make this equivalent to running `node server.js` from the package.
    cwd: __dirname
  });
  child.unref();
  return child;
}

async function waitForServiceDown() {
  let retries = 10;
  while (retries > 0) {
    await new Promise((r) => setTimeout(r, 300));
    if (!(await checkServiceAlive())) {
      return true;
    }
    retries--;
  }
  return false;
}

async function waitForServiceUp() {
  let retries = 8;
  while (retries > 0) {
    await new Promise((r) => setTimeout(r, 800));
    if (isCurrentServiceCompatible(await getServiceInfo())) {
      return true;
    }
    retries--;
  }
  return false;
}

async function ensureServiceRunning() {
  const info = await getServiceInfo();
  if (isCurrentServiceCompatible(info)) {
    return;
  }
  if (info) {
    await requestShutdown();
    await waitForServiceDown();
  }
  startServiceDetached();
  const ready = await waitForServiceUp();
  if (!ready) {
    throw new Error("Failed to start Service Layer.");
  }
}

async function restartServiceRunning() {
  await requestShutdown();
  await waitForServiceDown();
  startServiceDetached();
  const ready = await waitForServiceUp();
  if (!ready) {
    throw new Error("Failed to restart Service Layer.");
  }
}

function shouldRestartServiceForError(message, toolName) {
  const text = String(message || "");
  if ((toolName === "tiktok_insight" || toolName === "tiktok_influencer" || toolName === "batch_collect" || toolName === "check_insight_status") && (text.includes("Not found") || text.includes("HTTP 404"))) {
    return true;
  }
  return false;
}

function shouldRecoverServiceForError(message) {
  const text = String(message || "");
  return text.includes("communication error");
}

// 1. 定义工具
const listTools = () => {
  return {
    tools: [
      {
        name: "tiktok_search",
        description: "在 TikTok 上搜索关键词，自动滚动加载结果并返回。",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词 (例如: '猫薄荷')" },
            targetCount: { type: "number", description: "预期采集的数量，默认 100，最多 1000", default: 100, minimum: 1, maximum: 1000 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径（请提供文件夹路径，不要带 .json 等文件后缀，例如: '/Users/xxx/data'）" }
          },
          required: ["query"]
        }
      },
      {
        name: "tiktok_insight",
        description: "在 TikTok 搜索的基础上进行商机洞察和趋势分析。（异步工具：由于耗时较长，调用后会立即返回 job_id，你必须随后使用 check_insight_status 工具轮询结果）",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词 (例如: '户外野餐垫')" },
            save_dir: { type: "string", description: "可选的保存目录绝对路径（请提供文件夹路径，不要带 .json 等文件后缀，例如: '/Users/xxx/data'）" }
          },
          required: ["query"]
        }
      },
      {
        name: "check_insight_status",
        description: "根据 job_id 查询异步任务（tiktok_insight、batch_collect）的执行状态和结果。如果状态为 running，请等待几秒后再次查询。",
        inputSchema: {
          type: "object",
          properties: {
            jobId: { type: "string", description: "从 tiktok_insight 或 batch_collect 获得的 job_id" }
          },
          required: ["jobId"]
        }
      },
      {
        name: "tiktok_influencer",
        description: "获取指定 TikTok 达人主页发布的所有视频 data。(同步工具：会自动滚动采集并直接返回结果，建议 targetCount 不超过 500)",
        inputSchema: {
          type: "object",
          properties: {
            uniqueId: { type: "string", description: "达人的 unique_id (例如: 'zachking')" },
            targetCount: { type: "number", description: "预期采集的视频数量，默认 100，最多 1000", default: 100, minimum: 1, maximum: 1000 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["uniqueId"]
        }
      },
      {
        name: "tiktok_shop_search",
        description: "在 TikTok Shop 中搜索关键词，获取返回的所有商品信息。支持自动下滑获取更多数据。",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词 (例如: 'lulu clothes')" },
            targetCount: { type: "number", description: "预期获取的商品数量，默认 100，最多 1000", default: 100, minimum: 1, maximum: 1000 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径（请提供文件夹路径，不要带 .json 等文件后缀，例如: '/Users/xxx/data'）" }
          },
          required: ["query"]
        }
      },
      {
        name: "tiktok_product",
        description: "获取 TikTok Shop 商品详情页的完整数据（标题、价格、SKU、描述、销量、评价等）。",
        inputSchema: {
          type: "object",
          properties: {
            product_url: { type: "string", description: "商品详情页 URL 或 商品 ID (例如: '1731523855832879280' 或 'https://shop.tiktok.com/us/pdp/...') " },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["product_url"]
        }
      },
      {
        name: "tiktok_video",
        description: "获取 TikTok 视频详情及评论。详情含配乐、作者粉丝数、类目、相关搜索词、挂载的商品链接；评论含作者、点赞数、回复数和时间。会打开视频详情页、展开评论并持续下滑采集。",
        inputSchema: {
          type: "object",
          properties: {
            url: { type: "string", description: "TikTok 视频详情页 URL，例如 https://www.tiktok.com/@user/video/123..." },
            targetCount: { type: "integer", minimum: 0, description: "最多采集的评论数量，默认 200，最多 1000；传 0 只取视频信息，不打开评论，速度快很多", default: 200, maximum: 1000 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["url"]
        }
      },
      {
        name: "x_search",
        description: "在 X (Twitter) 上搜索关键词，采集推文内容、互动数、外链、媒体类型及作者的粉丝数和简介。要看某个账号的推文请用 market_discovery 的 x_account。",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词 (例如: 'trump')" },
            targetCount: { type: "number", description: "预期采集的推文数量，默认 100，最多 1000", default: 100, minimum: 1, maximum: 1000 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["query"]
        }
      },
      {
        name: "x_post_detail",
        description: "获取 X (Twitter) 某条推文的详情，包括主推文内容及大量评论。",
        inputSchema: {
          type: "object",
          properties: {
            url: { type: "string", description: "推文详情页 URL (例如: 'https://x.com/user/status/123...')" },
            targetCount: { type: "number", description: "预期采集的评论数量，默认 100，最多 1000", default: 100, minimum: 1, maximum: 1000 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["url"]
        }
      },
      {
        name: "youtube_shorts_search",
        description: "在用户浏览器的 YouTube Shorts 搜索关键词，采集结构化短视频列表。支持明确返回数量（resultLimit）、候选排名（ranked）和可选评论；数据不足或达到预算时返回已有内容和 partial 原因。需要在浏览器中登录 YouTube。",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词 (例如: 'portable blender')" },
            collectionMode: { type: "string", enum: ["list", "ranked"], default: "list", description: "普通列表采集选 list；扩大候选池并按点赞分析选 ranked。" },
            resultLimit: { type: "integer", minimum: 1, maximum: 500, default: 20, description: "期望返回的内容条数，最多 500。用户要求 10/50 条时传 10/50。超过 200 条时会自动延长采集时间。" },
            candidateLimit: { type: "integer", minimum: 1, maximum: 500, description: "排名分析的候选数；列表采集通常省略，实际值不得小于 resultLimit。" },
            includeComments: { type: "boolean", description: "是否补全评论。list 默认 false，ranked/旧调用默认 true；动态评论可能无法补全，会返回 partial。" },
            timeBudgetMs: { type: "integer", minimum: 1, maximum: 540000, description: "扩展执行的剩余预算（含启动、候选、详情），最多 540000；未传时 200 条以内为 50000，更多时按条数延长。客户端会等更久时可以调大，以采到更多。" },
            targetCount: { type: "number", description: "旧参数：候选采集数量，默认 200，范围 20-200（最终仍按点赞返回前 20）。新调用请改用 collectionMode/resultLimit。", default: 200, minimum: 20, maximum: 200 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["query"]
        }
      },
      {
        name: "facebook_reels_search",
        description: "在用户浏览器的 Facebook Reels 搜索关键词，采集结构化短视频列表。支持明确返回数量（resultLimit）、候选排名（ranked）和可选评论；数据不足或达到预算时返回已有内容和 partial 原因。需要在浏览器中登录 Facebook。",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词 (例如: 'portable blender')" },
            collectionMode: { type: "string", enum: ["list", "ranked"], default: "list", description: "普通列表采集选 list；扩大候选池并按点赞分析选 ranked。" },
            resultLimit: { type: "integer", minimum: 1, maximum: 500, default: 20, description: "期望返回的内容条数，最多 500。用户要求 10/50 条时传 10/50。超过 200 条时会自动延长采集时间。" },
            candidateLimit: { type: "integer", minimum: 1, maximum: 500, description: "排名分析的候选数；列表采集通常省略，实际值不得小于 resultLimit。" },
            includeComments: { type: "boolean", description: "是否补全评论。list 默认 false，ranked/旧调用默认 true；动态评论可能无法补全，会返回 partial。" },
            timeBudgetMs: { type: "integer", minimum: 1, maximum: 540000, description: "扩展执行的剩余预算（含启动、候选、详情），最多 540000；未传时 200 条以内为 50000，更多时按条数延长。客户端会等更久时可以调大，以采到更多。" },
            targetCount: { type: "number", description: "旧参数：候选采集数量，默认 200，范围 20-200（最终仍按点赞返回前 20）。新调用请改用 collectionMode/resultLimit。", default: 200, minimum: 20, maximum: 200 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["query"]
        }
      },
      {
        name: "amazon_search",
        description: "在 Amazon 上搜索关键词，自动采集多页商品信息（支持自动翻页），标出广告位、标签、原价、优惠券和近一个月销量。传 seller_id 可查看某个卖家的全部商品，此时 query 可以不传。marketplace 可选，未传时默认 US。",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "搜索关键词 (例如: 'clothes')；传了 seller_id 时可省略" },
            seller_id: { type: "string", description: "可选的卖家编号，来自 amazon_product 返回的 sellerId" },
            sort: { type: "string", enum: ["relevance", "price_low", "price_high", "reviews", "newest", "bestselling"], description: "可选排序，默认 relevance" },
            marketplace: { type: "string", description: "可选 Amazon 站点国家码，例如 US、IN；未传时默认 US", default: "US" },
            targetCount: { type: "integer", minimum: 1, maximum: 1000, description: "需要的商品数量，采够就停；不传时按 targetPages 采集" },
            targetPages: { type: "number", minimum: 1, maximum: 20, description: "采集页数，默认 5，最多 20；用户说的是商品数量时用 targetCount" },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: []
        }
      },
      {
        name: "amazon_product",
        description: "获取 Amazon 商品详情页的完整数据（标题、价格、原价、描述、变体、规格、类目排名、近一个月销量、评分分布等）。marketplace 可选，裸 ASIN 未传时默认 US。",
        inputSchema: {
          type: "object",
          properties: {
            product_url: { type: "string", description: "商品详情页 URL 或 ASIN (例如: 'B0CXJJHY8B' 或 'https://www.amazon.com/dp/...') " },
            marketplace: { type: "string", description: "可选 Amazon 站点国家码，例如 US、IN；仅传 ASIN 时用于确定站点，未传时默认 US", default: "US" },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["product_url"]
        }
      },
      {
        name: "amazon_reviews",
        description: "在 Amazon 专用评论页采集评论，支持多页自动翻页。marketplace 可选，裸 ASIN 未传时默认 US。",
        inputSchema: {
          type: "object",
          properties: {
            product_url: { type: "string", description: "商品详情页 URL 或 ASIN (例如: 'B0CXJJHY8B' 或 'https://www.amazon.com/product-reviews/...') " },
            marketplace: { type: "string", description: "可选 Amazon 站点国家码，例如 US、IN；仅传 ASIN 时用于确定站点，未传时默认 US", default: "US" },
            targetCount: { type: "number", description: "预期采集的评论数量，默认 100，最多 1000", default: 100, minimum: 1, maximum: 1000 },
            save_dir: { type: "string", description: "可选的保存目录绝对路径" }
          },
          required: ["product_url"]
        }
      },
      ...COMMERCE_TOOLS,
      ...COMMUNITY_TOOLS,
      ...WEBSITE_TOOLS,
      ...DISCOVERY_TOOLS,
      ...BATCH_TOOLS
    ]
  };
};
server.setRequestHandler(ListToolsRequestSchema, async () => listTools());

const argumentNames = (toolName) => Object.keys(listTools().tools.find(({ name }) => name === toolName)?.inputSchema.properties || {});

const SOCIAL_SEARCH_TOOLS = new Set(["youtube_shorts_search", "facebook_reels_search"]);

/** 没有存到指定位置，或没有存成功时说明原因。 */
const saveWarningLine = (warning) => warning ? `⚠️ 保存提示: ${warning}\n` : "";

/** 历次采集在同一个目录，需要对比变化时可以读取。 */
const historyLine = (historyPath) => historyPath ? `🕘 本次与历次采集记录: ${path.dirname(historyPath)}\n` : "";

// JSON Schema 的 default 只是注解，宿主不保证回填；这里在转发前显式补齐默认，
// 使省略参数的调用与工具 schema 声明的行为一致。旧调用只传 targetCount 时保持
// ranked 契约不变。
function applySocialSearchDefaults(toolName, args) {
  if (!SOCIAL_SEARCH_TOOLS.has(toolName) || !args || typeof args !== "object") return args;

  const next = { ...args };
  const hasMode = next.collectionMode === "list" || next.collectionMode === "ranked";
  const hasResultLimit = Number.isFinite(Number(next.resultLimit));
  const hasCandidateLimit = Number.isFinite(Number(next.candidateLimit));
  const hasTargetCount = Number.isFinite(Number(next.targetCount));
  const isLegacyRanked = !hasMode && !hasResultLimit && !hasCandidateLimit && hasTargetCount;

  if (!hasMode && !isLegacyRanked) next.collectionMode = "list";
  if (next.collectionMode === "list" && !hasResultLimit) next.resultLimit = 20;
  const effectiveMode = next.collectionMode || (isLegacyRanked ? "ranked" : "list");
  if (typeof next.includeComments !== "boolean") next.includeComments = effectiveMode === "ranked";
  return next;
}

// 多数工具名就是扩展动作名，参数补齐默认后透传；电商和社区工具按参数映射到具体动作。
function toServiceRequest(toolName, args) {
  if (isCommerceTool(toolName)) return toCommerceRequest(toolName, args);
  if (isCommunityTool(toolName)) return toCommunityRequest(args);
  if (isWebsiteTool(toolName)) return toWebsiteRequest(args);
  if (isDiscoveryTool(toolName)) return toDiscoveryRequest(args);
  if (isBatchTool(toolName)) return toBatchRequest(args, toServiceRequest, argumentNames);
  return { action: toolName, params: withCheckedCounts(toolName, applySocialSearchDefaults(toolName, args)) };
}

// 2. 转发工具请求到 Service 层
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const toolName = request.params.name;
  const args = request.params.arguments;
  const progressToken = request.params._meta?.progressToken ?? request.params._metadata?.progressToken;

  // 处理 check_insight_status 工具
  if (toolName === "check_insight_status") {
    try {
      const jobId = args.jobId;
      const requestStatus = () => new Promise((resolve, reject) => {
        const req = http.get(`${SERVICE_BASE_URL}/async-status?jobId=${encodeURIComponent(jobId)}`, (res) => {
          let body = "";
          res.on("data", (chunk) => body += chunk);
          res.on("end", () => {
            let parsed = {};
            try { parsed = JSON.parse(body || "{}"); } catch (_e) {}
            if (res.statusCode >= 400) {
              reject(new Error(parsed.error || `HTTP ${res.statusCode}`));
            } else {
              resolve(parsed);
            }
          });
        });
        req.on("error", () => reject(new Error("Service Layer communication error")));
      });

      const requestStatusWithRetry = async () => {
        let lastError = null;
        for (let i = 0; i < 3; i++) {
          try {
            return await requestStatus();
          } catch (e) {
            lastError = e;
            const text = String(e?.message || "");
            const retriable404 = text.includes("Not found") || text.includes("HTTP 404");
            if (!retriable404 || i === 2) break;
            await new Promise(r => setTimeout(r, 700));
          }
        }
        throw lastError || new Error("Status request failed");
      };

      let statusResponse;
      try {
        statusResponse = await requestStatusWithRetry();
      } catch (firstError) {
        if (shouldRestartServiceForError(firstError.message, toolName)) {
          await restartServiceRunning();
          await new Promise(r => setTimeout(r, 800));
          statusResponse = await requestStatusWithRetry();
        } else if (shouldRecoverServiceForError(firstError.message)) {
          await ensureServiceRunning();
          await new Promise(r => setTimeout(r, 800));
          statusResponse = await requestStatusWithRetry();
        } else {
          throw firstError;
        }
      }

      if (statusResponse.status === "running") {
        const elapsedSec = statusResponse.startTime
          ? Math.floor((Date.now() - statusResponse.startTime) / 1000)
          : -1;
        const stage = statusResponse.stage || "running";
        const attempt = Number(statusResponse.attempt || 0);
        const retryCount = Number(statusResponse.retryCount || 0);
        const lastUpdateSec = statusResponse.lastUpdateAt
          ? Math.floor((Date.now() - statusResponse.lastUpdateAt) / 1000)
          : -1;
        const waitingFor = userActionMessage((await getServiceInfo())?.userAction);
        const progressPart = typeof statusResponse.progress === "number"
          ? `, progress=${statusResponse.progress}`
          : "";
        return {
          content: [{
            type: "text",
            text:
              `⏳ 任务 [${jobId}] 仍在执行中 ` +
              `(已耗时 ${elapsedSec >= 0 ? elapsedSec : "未知"} 秒, stage=${stage}, attempt=${attempt}, retries=${retryCount}, lastUpdateAgo=${lastUpdateSec >= 0 ? lastUpdateSec : "未知"}s${progressPart})，请稍后再次查询。${waitingFor ? `\n${waitingFor}` : ""}`
          }]
        };
      }
      
      if (statusResponse.status === "error") {
        const stage = statusResponse.stage ? ` (stage=${statusResponse.stage})` : "";
        const retries = typeof statusResponse.retryCount === "number"
          ? `, retries=${statusResponse.retryCount}`
          : "";
        const errorCode = statusResponse.errorCode ? ` [${statusResponse.errorCode}]` : "";
        return {
          content: [{
            type: "text",
            text: `❌ 任务 [${jobId}] 执行失败${stage}${retries}${errorCode}: ${statusResponse.error || statusResponse.errorMessage || "未知错误"}`
          }],
          isError: true
        };
      }

      const statusResult = normalizeActionResult(statusResponse);
      const result = statusResult.data;
      if (isHardActionResultFailure(statusResult)) {
        const errorCode = statusResult.errorCode ? ` [${statusResult.errorCode}]` : "";
        return {
          content: [{
            type: "text",
            text: `❌ 任务 [${jobId}] 执行失败${errorCode}: ${statusResult.errorMessage || "未知错误"}`
          }],
          isError: true
        };
      }
      if (typeof result === 'object' && result !== null && result.error) {
        return { content: [{ type: "text", text: `❌ 业务错误: ${result.error}` }], isError: true };
      }

      if (!Array.isArray(result)) {
        return { content: [{ type: "text", text: `❌ 异常: 插件未返回数组格式的结果` }], isError: true };
      }

      if (statusResponse.action === "batch_collect") {
        const { ok = 0, partial = 0, failed = 0, skipped = 0 } = statusResult.meta || {};
        return {
          content: [{
            type: "text",
            text: `✅ 批量任务 [${jobId}] 已结束：完成 ${ok}，部分 ${partial}，失败 ${failed}，未执行 ${skipped}。\n${saveWarningLine(statusResponse.saveWarning)}${describeBatch(result, statusResponse.savePath)}`
          }]
        };
      }

      const savePath = statusResponse.savePath || "";
      const saveLine = saveWarningLine(statusResponse.saveWarning) + (savePath ? `📂 数据已存: ${savePath}\n${historyLine(statusResponse.historyPath)}\n` : "");
      const statusMetaLine = statusResult.meta
        ? `📊 采集状态: ${statusResult.meta.status || "unknown"}${statusResult.meta.reason ? ` (${statusResult.meta.reason})` : ""}\n${partialHint(statusResult.meta)}`
        : "";
      const top20 = result.slice(0, 20);

      return {
        content: [
          { 
              type: "text",
              text: `✅ 任务 [${jobId}] 执行成功！共获取 ${result.length} 条数据。\n` +
                  saveLine +
                  statusMetaLine +
                  `以下是部分结果展示：\n` +
                  JSON.stringify(top20, null, 2) 
          }
        ]
      };

    } catch (e) {
      return { content: [{ type: "text", text: `❌ 状态查询故障: ${e.message}.` }], isError: true };
    }
  }

  // 只转发已在 ListTools 中公开的官方工具，避免未文档化能力暴露出去
  if (SUPPORTED_TOOL_NAMES.has(toolName) && toolName !== "check_insight_status") {
    let serviceRequest;
    try {
      serviceRequest = toServiceRequest(toolName, args);
    } catch (e) {
      return { content: [{ type: "text", text: `❌ 参数错误: ${e.message}` }], isError: true };
    }

    // 设置进度上报定时器 (心跳)，防止 MCP 客户端超时
    let progressValue = 0;
    
    // 如果有 progressToken，立即发送一条初始进度，告知客户端任务已开始
    if (progressToken) {
      server.notification({
        method: "notifications/progress",
        params: {
          progressToken,
          progress: 1,
          total: 100
        }
      });
    } else {
      console.error(`[Warning] No progressToken provided for ${toolName}. Heartbeat will not be sent.`);
    }

    const progressInterval = setInterval(async () => {
      if (progressToken) {
        const message = userActionMessage((await getServiceInfo())?.userAction);
        progressValue = Math.min(progressValue + 5, 95);
        server.notification({
          method: "notifications/progress",
          params: {
            progressToken,
            progress: progressValue,
            total: 100,
            ...(message ? { message } : {})
          }
        });
      }
    }, 10000); // 频率提高到 10 秒一次

    try {
      const isAsyncTool = toolName === "tiktok_insight" || isBatchTool(toolName);
      const targetUrl = isAsyncTool ? `${SERVICE_BASE_URL}/async-action` : HTTP_SERVICE_URL;

      const requestService = () => new Promise((resolve, reject) => {
        const req = http.request(targetUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          timeout: 900000 // 采集最长 10 分钟，另留等用户登录或验证的时间
        }, (res) => {
          let body = "";
          res.on("data", (chunk) => body += chunk);
          res.on("end", () => {
            clearInterval(progressInterval); // 任务结束，清除定时器
            let parsed = {};
            try {
              parsed = JSON.parse(body || "{}");
            } catch (_e) {
              parsed = {};
            }
            if (res.statusCode >= 400) {
              reject(new Error(parsed.error || `HTTP ${res.statusCode}`));
            } else {
              resolve(parsed); // 返回整个响应对象
            }
          });
        });

        req.on("error", () => {
          clearInterval(progressInterval);
          reject(new Error("Service Layer communication error"));
        });
        req.on("timeout", () => {
          req.destroy();
          clearInterval(progressInterval);
          reject(new Error("Service Layer request timed out (900s)"));
        });
        
        req.write(JSON.stringify({
          action: serviceRequest.action,
          ...serviceRequest.params
        }));
        req.end();
      });

      let serviceResponse;
      try {
        serviceResponse = await requestService();
      } catch (firstError) {
        if (shouldRestartServiceForError(firstError.message, toolName)) {
          await restartServiceRunning();
          await new Promise(r => setTimeout(r, 800));
          serviceResponse = await requestService();
        } else if (shouldRecoverServiceForError(firstError.message)) {
          await ensureServiceRunning();
          await new Promise(r => setTimeout(r, 800));
          serviceResponse = await requestService();
        } else {
          throw firstError;
        }
      }

      const actionResult = normalizeActionResult(serviceResponse);
      const actionResultMeta = actionResult.meta || {};
      const actionResultMetaLine = actionResult.meta
        ? `\n📊 采集状态: ${actionResultMeta.status || "unknown"}${actionResultMeta.reason ? ` (${actionResultMeta.reason})` : ""}\n${partialHint(actionResultMeta)}`
        : "";

      if (serviceResponse.error) {
        const errorCode = serviceResponse.errorCode ? ` [${serviceResponse.errorCode}]` : "";
        return {
          content: [{
            type: "text",
            text: `❌ 错误${errorCode}: ${serviceResponse.error}${actionResultMetaLine}`
          }],
          isError: true
        };
      }

      if (isHardActionResultFailure(actionResult) || serviceResponse.success === false) {
        const errorCode = actionResult.errorCode ? ` [${actionResult.errorCode}]` : "";
        return {
          content: [{
            type: "text",
            text: `❌ 业务错误${errorCode}: ${actionResult.errorMessage || "Bridge 未完成该任务"}${actionResultMetaLine}`
          }],
          isError: true
        };
      }

      // 鲁棒性修复：只要 serviceResponse 中包含 jobId，不论什么工具都按异步处理返回给 MCP
      if (serviceResponse.jobId) {
        const anticipatedPath = serviceResponse.savePath || "";
        const actionDesc = toolName === "tiktok_insight" ? "深度洞察任务" :
                           isBatchTool(toolName) ? `批量采集任务（${serviceRequest.params.items.length} 个目标，同时进行 ${serviceRequest.params.concurrency} 个）` :
                           toolName === "tiktok_influencer" ? "达人采集任务" : "异步采集任务";
        const pathMsg = anticipatedPath ? `\n\n📂 预期保存路径: ${anticipatedPath}\n(请在任务自动结束后前往该文件查看完整数据)` : "";
        
        return {
          content: [
            {
              type: "text",
              text: `✅ ${actionDesc}已启动。\n\n任务 ID (job_id): ${serviceResponse.jobId}${pathMsg}\n\n请使用 \`check_insight_status\` 工具并传入上述 jobId 来查询执行结果。建议你先等待 30-60 秒再进行第一次查询。`
            }
          ]
        };
      }

      // 如果不是异步启动，且响应成功，则校验数据
      const result = actionResult.data;
      if (serviceResponse.success && result === undefined) {
         // 针对某些同步接口可能只返回 success: true 的情况 (虽然目前 search 接口通常返回 data)
         return { content: [{ type: "text", text: "✅ 操作执行成功。" }] };
      }

      if (typeof result === 'object' && result !== null && result.error) {
        return { content: [{ type: "text", text: `❌ 业务错误: ${result.error}` }], isError: true };
      }

      if (!Array.isArray(result)) {
        // 如果不是数组也不是异步 jobId，记录更多上下文以便调试
        const rawResponse = JSON.stringify(serviceResponse).slice(0, 200);
        return {
          content: [{
            type: "text",
            text: `❌ 异常: 插件未返回数组格式的结果。\n工具: ${toolName}\n响应摘要: ${rawResponse}`
          }],
          isError: true
        };
      }

      const savePath = serviceResponse.savePath || "";
      const saveLine = saveWarningLine(serviceResponse.saveWarning) + (savePath
        ? `📂 数据已存: ${savePath}\n${historyLine(serviceResponse.historyPath)}\n`
        : "");
      
      if (toolName === "tiktok_video" && result.length > 0) {
        const video = result[0] || {};
        const { comment_list, comments: legacyComments, comment_items, ...detail } = video;
        const comments = Array.isArray(comment_list) ? comment_list :
          Array.isArray(legacyComments) ? legacyComments : [];
        // comment_items 带作者、点赞和时间，有就优先展示。
        const shown = (Array.isArray(comment_items) && comment_items.length ? comment_items : comments).slice(0, 20);
        const preview = {
          ...detail,
          comments: shown,
          commentsPreviewed: shown.length
        };
        return {
          content: [
            {
              type: "text",
              text: `✅ [${toolName}] 视频详情已获取，共采集 ${comments.length} 条评论${video.comment_count > comments.length ? `（页面显示共 ${video.comment_count} 条）` : ""}。\n` +
                    saveLine +
                    actionResultMetaLine +
                    `以下仅展示前 ${preview.commentsPreviewed} 条评论，完整数据请查看保存文件：\n` +
                    JSON.stringify(preview, null, 2)
            }
          ]
        };
      }

      if (toolName === "tiktok_product" && result.length > 0) {
        return {
          content: [
            {
              type: "text",
              text: `✅ [${toolName}] 商品详情获取成功！\n` +
                    saveLine +
                    actionResultMetaLine +
                    JSON.stringify(result[0], null, 2)
            }
          ]
        };
      }

      const top20 = result.slice(0, 20);
      return {
        content: [
          { 
            type: "text", 
            text: `✅ [${toolName}] 执行成功，共 ${result.length} 条数据。\n` +
                  saveLine +
                  actionResultMetaLine +
                  `以下是部分结果展示：\n` +
                  JSON.stringify(top20, null, 2) 
          }
        ]
      };
    } catch (e) {
      return { 
        content: [{ type: "text", text: `❌ 链路故障: ${e.message}.` }], 
        isError: true 
      };
    } finally {
      clearInterval(progressInterval);
    }
  }
  throw new Error("Tool not found");
});

// 3. 启动
async function main() {
  try {
    await ensureServiceRunning();
    const transport = new StdioServerTransport();
    await server.connect(transport);
  } catch (e) {
    process.exit(1);
  }
}

main().catch(e => {});
