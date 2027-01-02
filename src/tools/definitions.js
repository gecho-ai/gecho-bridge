"use strict";

// 全部 MCP 工具的唯一定义。电商、社区、网站、机会发现和批量工具在各自文件里定义，这里汇总，
// 并统一补上标题、行为标注和页面。

const { COMMERCE_TOOLS } = require("../../commerce-tools");
const { COMMUNITY_TOOLS } = require("../../community-tools");
const { WEBSITE_TOOLS } = require("../../website-tools");
const { DISCOVERY_TOOLS } = require("../../discovery-tools");
const { BATCH_TOOLS } = require("../../batch-collect");
const { MONITOR_TOOLS } = require("../monitors/tools");
const { RESULT_TOOLS } = require("../results/tools");

const WORKBENCH_URI = "ui://gecho/workbench.html";

const SOCIAL_AND_AMAZON_TOOLS = [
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
  }
];

const NO_ARGUMENTS = { type: "object", properties: {}, additionalProperties: false };

const ACCOUNT_TOOLS = [
  {
    name: "open_gecho",
    description: "打开 Gecho 工作台：查看本机 Bridge、浏览器扩展和 Gecho 账号的状态，并告诉用户下一步该做什么。用户说“打开 Gecho”或采集连不上时调用；传 resultId 可以在页面上重新打开之前的采集结果。",
    inputSchema: {
      type: "object",
      properties: { resultId: { type: "string", description: "可选，要在页面上打开的采集结果编号" } },
      additionalProperties: false
    }
  },
  {
    name: "gecho_login",
    description: "登录 Gecho：已登录时直接返回状态；未登录时返回官网登录地址，请用户在浏览器打开并完成登录，扩展会自动同步。登录后可再次调用来确认。",
    inputSchema: NO_ARGUMENTS
  },
  {
    name: "gecho_auth_status",
    description: "供工作台页面等待登录完成时查询登录状态。",
    inputSchema: NO_ARGUMENTS
  }
];

const TITLES = {
  open_gecho: "打开 Gecho",
  gecho_login: "登录 Gecho",
  gecho_auth_status: "查询登录状态",
  tiktok_search: "TikTok 搜索",
  tiktok_insight: "TikTok 洞察",
  check_insight_status: "查询任务进度",
  tiktok_influencer: "TikTok 达人视频",
  tiktok_shop_search: "TikTok Shop 商品搜索",
  tiktok_product: "TikTok Shop 商品详情",
  tiktok_video: "TikTok 视频详情与评论",
  x_search: "X 搜索",
  x_post_detail: "X 推文详情与评论",
  youtube_shorts_search: "YouTube Shorts 搜索",
  facebook_reels_search: "Facebook Reels 搜索",
  amazon_search: "Amazon 商品搜索",
  amazon_product: "Amazon 商品详情",
  amazon_reviews: "Amazon 商品评论",
  ecommerce_search: "电商商品搜索",
  ecommerce_product: "电商商品详情",
  ecommerce_reviews: "电商商品评论",
  community_collect: "社区内容采集",
  website_insight: "网站分析",
  market_discovery: "市场机会发现",
  batch_collect: "批量采集",
  get_result: "读取采集结果",
  list_results: "最近的采集结果",
  compare_results: "对比两次采集",
  save_selection: "保存勾选",
  create_monitor: "新建监控",
  list_monitors: "查看监控",
  update_monitor: "管理监控"
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
// 采集会打开用户的浏览器并写本地文件，不能标成只读。
const COLLECTS = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
const READ_ONLY_TOOLS = new Set(["open_gecho", "gecho_login", "gecho_auth_status", "check_insight_status", "get_result", "list_results", "compare_results", "list_monitors"]);
// 只写本机的勾选记录，不访问网页。
const LOCAL_WRITE = { ...COLLECTS, openWorldHint: false };

const BEHAVIOURS = { save_selection: LOCAL_WRITE, update_monitor: { ...COLLECTS, destructiveHint: true } };
const behaviourOf = (name) => (READ_ONLY_TOOLS.has(name) ? READ_ONLY : BEHAVIOURS[name] || COLLECTS);

const PAGE = { resourceUri: WORKBENCH_URI };
// 返回一组条目的采集工具，共用同一个结果页。
const LIST_TOOLS = [
  "tiktok_search", "tiktok_influencer", "tiktok_shop_search", "x_search", "youtube_shorts_search", "facebook_reels_search",
  "amazon_search", "amazon_reviews", "ecommerce_search", "ecommerce_reviews", "community_collect", "market_discovery"
];
const TOOL_META = {
  // 全局侧栏入口只挂在打开工作台的工具上；其余工具在对话里按需出现。
  open_gecho: { ui: PAGE, "openai/ui": { entrypoints: [{ type: "global" }] } },
  gecho_login: { ui: PAGE },
  gecho_auth_status: { ui: { ...PAGE, visibility: ["app"] } },
  tiktok_insight: { ui: PAGE },
  ...Object.fromEntries(LIST_TOOLS.map((name) => [name, { ui: PAGE }])),
  // 页面会调用它轮询，但模型每查一次进度不需要再出现一个页面。
  check_insight_status: { ui: { visibility: ["model", "app"] } },
  get_result: { ui: { visibility: ["model", "app"] } },
  list_results: { ui: { visibility: ["model", "app"] } },
  compare_results: { ui: { visibility: ["model", "app"] } },
  save_selection: { ui: { visibility: ["app"] } },
  create_monitor: { ui: PAGE },
  list_monitors: { ui: PAGE },
  update_monitor: { ui: { visibility: ["model", "app"] } }
};

const TOOLS = [
  ...ACCOUNT_TOOLS,
  ...SOCIAL_AND_AMAZON_TOOLS,
  ...COMMERCE_TOOLS,
  ...COMMUNITY_TOOLS,
  ...WEBSITE_TOOLS,
  ...DISCOVERY_TOOLS,
  ...BATCH_TOOLS,
  ...RESULT_TOOLS,
  ...MONITOR_TOOLS
].map((tool) => ({
  ...tool,
  title: TITLES[tool.name],
  annotations: behaviourOf(tool.name),
  ...(TOOL_META[tool.name] ? { _meta: TOOL_META[tool.name] } : {})
}));

const toolNames = TOOLS.map(({ name }) => name);

const isPageOnly = ({ _meta }) => _meta?.ui?.visibility?.includes("model") === false;

/** 不支持页面的宿主看不到只给页面用的工具。 */
const listTools = ({ pages = true } = {}) => (pages ? TOOLS : TOOLS.filter((tool) => !isPageOnly(tool)));

/** 工具对应的页面；没有页面时返回 undefined。 */
const pageUri = (toolName) => TOOL_META[toolName]?.ui?.resourceUri;

const inputSchema = (toolName) => TOOLS.find(({ name }) => name === toolName)?.inputSchema || {};
const argumentNames = (toolName) => Object.keys(inputSchema(toolName).properties || {});
const requiredArguments = (toolName) => inputSchema(toolName).required || [];

module.exports = { LIST_TOOLS, WORKBENCH_URI, argumentNames, listTools, pageUri, requiredArguments, toolNames };
