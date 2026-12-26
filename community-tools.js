// 海外社区采集：平台是参数，搜索和单帖由 query / url 区分（控制工具总数）。

const SORTS = ["relevance", "hot", "top", "new", "comments"];
const TIME_RANGES = ["all", "year", "month", "week", "day", "hour"];
const { MAX_TARGET_COUNT } = require("./collect-limits");

const PLATFORMS = {
  reddit: {
    home: "https://www.reddit.com/",
    maxQueryLength: 300,
    search: { action: "reddit_search", fallback: 25, max: MAX_TARGET_COUNT },
    detail: { action: "reddit_post_detail", fallback: 50, max: MAX_TARGET_COUNT },
    urlPattern: /^https:\/\/(?:redd\.it\/\w+|(?:\w+\.)?reddit\.com\/(?:.+\/)?comments\/\w+)/i,
    urlHint: "url 必须是带 /comments/ 的 Reddit 帖子链接，不支持 /s/ 分享链接。"
  },
  pinterest: {
    home: "https://www.pinterest.com/",
    maxQueryLength: 200,
    search: { action: "pinterest_search", fallback: 25, max: MAX_TARGET_COUNT },
    detail: { action: "pinterest_pin", fallback: 1, max: 1 },
    urlPattern: /^https:\/\/(?:[a-z]{2,3}\.)?pinterest\.com\/pin\/(?:[^/]+--)?\d{6,25}(?:[/?#]|$)/i,
    urlHint: "url 必须是 pinterest.com/pin/数字ID 链接，不支持 pin.it 短链。"
  },
  youtube: {
    home: "https://www.youtube.com/",
    maxQueryLength: 200,
    search: { action: "youtube_video_search", fallback: 25, max: MAX_TARGET_COUNT },
    detail: { action: "youtube_video_detail", fallback: 50, max: MAX_TARGET_COUNT },
    urlPattern: /^https:\/\/(?:youtu\.be\/|(?:(?:www|m)\.)?youtube\.com\/(?:live\/|watch\?(?:[^#]*&)?v=))[\w-]{11}(?:[/?&#]|$)/,
    urlHint: "url 必须是 YouTube 普通视频链接（/watch?v=、/live/ 或 youtu.be），不支持 Shorts。"
  },
  trustpilot: {
    home: "https://www.trustpilot.com/",
    maxQueryLength: 200,
    search: { action: "trustpilot_search", fallback: 25, max: 500 },
    detail: { action: "trustpilot_company", fallback: 50, max: MAX_TARGET_COUNT },
    urlPattern: /^https:\/\/(?:[a-z]{2,3}(?:-[a-z]{2})?\.)?trustpilot\.com\/review\/[\w.%-]{2,253}(?:[/?#]|$)/i,
    urlHint: "url 必须是 trustpilot.com/review/公司域名 链接。"
  },
  instagram: {
    home: "https://www.instagram.com/",
    maxQueryLength: 200,
    search: { action: "instagram_search", fallback: 12, max: 100 }
  },
  threads: {
    home: "https://www.threads.com/",
    maxQueryLength: 200,
    search: { action: "threads_search", fallback: 25, max: 500 }
  },
  tumblr: {
    home: "https://www.tumblr.com/",
    maxQueryLength: 200,
    search: { action: "tumblr_search", fallback: 25, max: 500 }
  }
};
const PLATFORM_NAMES = Object.keys(PLATFORMS);
const ACTION_HOMES = new Map(PLATFORM_NAMES.flatMap((name) => {
  const { home, search, detail } = PLATFORMS[name];
  return [[search.action, home], ...(detail ? [[detail.action, home]] : [])];
}));

const COMMUNITY_TOOLS = [
  {
    name: "community_collect",
    description: "采集海外社区内容，用于了解真实需求。platform=reddit：传 query 搜索帖子（标题、社区、得分、评论数），传 url 获取单帖正文和评论。platform=pinterest：传 query 搜索 Pin（标题、店铺、价格、图片，已排除付费推广），传 url 获取单个 Pin 的详情（描述、价格、评分、点赞数、外链）。platform=youtube：传 query 搜索普通视频（标题、频道、播放量、时长），传 url 获取视频信息（精确发布时间、标签、分类、完整简介、字幕语言）和一级评论；看某个频道的全部视频请用 market_discovery 的 youtube_channel；Shorts 请用 youtube_shorts_search。platform=trustpilot：传 query 搜索品牌或店铺（评分、评价数），传 url 获取公司评分分布和近期买家评价，适合分析竞品差评。platform=instagram：只支持传 query 搜索帖子（正文、点赞数、发布时间、页面显示的前几条评论），需要用户已登录，会逐个点开帖子，每条约 4 秒。platform=threads 或 tumblr：只支持传 query 搜索帖子（正文、点赞、评论、转发数）；threads 未登录时只能看到几条，会请用户登录。query 和 url 必须且只能传一个。只读取用户浏览器当前可见的内容，遇到登录或人机验证时会暂停，并在浏览器里提示用户手动处理（最多约 4 分钟），完成后自动继续；如果返回 LOGIN_REQUIRED 或 VERIFICATION_REQUIRED，请让用户在已打开的标签页完成后再重试。",
    inputSchema: {
      type: "object",
      properties: {
        platform: { type: "string", enum: PLATFORM_NAMES, description: "社区平台" },
        query: { type: "string", minLength: 1, maxLength: PLATFORMS.reddit.maxQueryLength, description: "搜索关键词，建议用英文 (例如: 'portable blender')；reddit 最多 300 字符，其他平台最多 200" },
        url: { type: "string", description: "帖子、Pin、视频或 Trustpilot 公司页的完整链接，优先使用搜索结果返回的 url" },
        subreddit: { type: "string", description: "仅 reddit 搜索可用：只在指定社区内搜索 (例如: 'BuyItForLife')" },
        sort: { type: "string", enum: SORTS, description: "仅 reddit 搜索可用：排序方式，默认 relevance" },
        time_range: { type: "string", enum: TIME_RANGES, description: "仅 reddit 搜索可用：发帖时间范围，默认 all" },
        targetCount: { type: "integer", minimum: 1, maximum: MAX_TARGET_COUNT, description: "搜索时为结果数（默认 25，最多 1000，trustpilot、threads、tumblr 最多 500，instagram 默认 12、最多 100）；reddit 单帖和 youtube 单个视频时为评论数（默认 50，最多 1000）；trustpilot 公司页时为评价数（默认 50，最多 1000）；pinterest 单个 Pin 不需要传" },
        save_dir: { type: "string", description: "可选的保存目录绝对路径" }
      },
      required: ["platform"],
      additionalProperties: false
    }
  }
];

const isCommunityTool = (toolName) => toolName === "community_collect";
const readText = (value) => (typeof value === "string" ? value.trim() : "");

function readChoice(value, name, choices) {
  const text = readText(value);
  if (text && !choices.includes(text)) throw new Error(`${name} 必须是 ${choices.join("、")} 之一。`);
  return text;
}

function readRedditFilters(input) {
  const subreddit = readText(input.subreddit).replace(/^\/?r\//i, "");
  if (subreddit && !/^\w{2,21}$/.test(subreddit)) throw new Error("subreddit 名称无效。");
  const sort = readChoice(input.sort, "sort", SORTS);
  const timeRange = readChoice(input.time_range, "time_range", TIME_RANGES);
  return { ...(subreddit ? { subreddit } : {}), ...(sort ? { sort } : {}), ...(timeRange ? { time_range: timeRange } : {}) };
}

function readTargetCount(value, { fallback, max }) {
  const targetCount = value ?? fallback;
  if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > max) {
    throw new Error(max === 1 ? "获取单个 Pin 时 targetCount 只能是 1。" : `targetCount 必须是 1-${max} 的整数。`);
  }
  return targetCount;
}

// 宿主不保证按 JSON Schema 校验参数，这里再校验一次，避免无效请求拉起浏览器。
function toCommunityRequest(args) {
  const input = args && typeof args === "object" ? args : {};
  const platform = readText(input.platform).toLowerCase();
  if (!PLATFORM_NAMES.includes(platform)) throw new Error(`platform 必须是 ${PLATFORM_NAMES.join("、")} 之一。`);
  const query = readText(input.query);
  const url = readText(input.url);
  if (Boolean(query) === Boolean(url)) throw new Error("query 和 url 必须且只能传一个。");

  const config = PLATFORMS[platform];
  const filters = readRedditFilters(input);
  const filterNames = Object.keys(filters);
  if (filterNames.length && (platform !== "reddit" || url)) {
    throw new Error(`${filterNames.join("、")} 只能用于 reddit 搜索。`);
  }
  if (query.length > config.maxQueryLength) throw new Error(`query 不能超过 ${config.maxQueryLength} 个字符。`);
  if (url && !config.detail) throw new Error(`${platform} 只支持 query 搜索。`);
  if (url && !config.urlPattern.test(url)) throw new Error(config.urlHint);

  const target = query ? config.search : config.detail;
  const saveDir = readText(input.save_dir);
  return {
    action: target.action,
    params: {
      ...(query ? { query } : { url }),
      ...filters,
      targetCount: readTargetCount(input.targetCount, target),
      ...(saveDir ? { save_dir: saveDir } : {})
    }
  };
}

const getCommunityHomeUrl = (action) => ACTION_HOMES.get(String(action || "")) || "";

module.exports = { COMMUNITY_TOOLS, isCommunityTool, toCommunityRequest, getCommunityHomeUrl };
