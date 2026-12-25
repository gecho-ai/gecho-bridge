// Reddit 采集：搜索和单帖共用一个工具，由参数区分（控制工具总数）。

const SORTS = ["relevance", "hot", "top", "new", "comments"];
const TIME_RANGES = ["all", "year", "month", "week", "day", "hour"];
const MAX_QUERY_LENGTH = 300;
const REDDIT_HOME_URL = "https://www.reddit.com/";
const TARGETS = {
  reddit_search: { fallback: 25, max: 200 },
  reddit_post_detail: { fallback: 50, max: 500 }
};

const REDDIT_TOOLS = [
  {
    name: "reddit_collect",
    description: "采集 Reddit。传 query 搜索帖子（标题、社区、得分、评论数、链接）；传 url 获取单个帖子的正文和评论。query 和 url 必须且只能传一个。只读取用户浏览器当前可见的内容，遇到登录或人机验证需用户手动处理后再试，不要自动重试。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: MAX_QUERY_LENGTH, description: "搜索关键词，建议用英文 (例如: 'portable blender')" },
        url: { type: "string", description: "帖子完整链接，优先使用搜索结果返回的 url；不支持 /s/ 分享链接 (例如: 'https://www.reddit.com/r/Cooking/comments/abc123/')" },
        subreddit: { type: "string", description: "仅搜索时可用：只在指定社区内搜索 (例如: 'BuyItForLife')" },
        sort: { type: "string", enum: SORTS, default: "relevance", description: "仅搜索时可用：排序方式" },
        time_range: { type: "string", enum: TIME_RANGES, default: "all", description: "仅搜索时可用：发帖时间范围" },
        targetCount: { type: "integer", minimum: 1, maximum: TARGETS.reddit_post_detail.max, description: "搜索时为帖子数（默认 25，最多 200）；单帖时为评论数（默认 50，最多 500）" },
        save_dir: { type: "string", description: "可选的保存目录绝对路径" }
      },
      additionalProperties: false
    }
  }
];

const isRedditTool = (toolName) => toolName === "reddit_collect";
const readText = (value) => (typeof value === "string" ? value.trim() : "");

function readChoice(value, name, choices) {
  const text = readText(value);
  if (text && !choices.includes(text)) throw new Error(`${name} 必须是 ${choices.join("、")} 之一。`);
  return text;
}

// 宿主不保证按 JSON Schema 校验参数，这里再校验一次，避免无效请求拉起浏览器。
function toRedditRequest(args) {
  const input = args && typeof args === "object" ? args : {};
  const query = readText(input.query);
  const url = readText(input.url);
  if (Boolean(query) === Boolean(url)) throw new Error("query 和 url 必须且只能传一个。");

  const action = query ? "reddit_search" : "reddit_post_detail";
  const params = {};
  const subreddit = readText(input.subreddit).replace(/^\/?r\//i, "");
  const sort = readChoice(input.sort, "sort", SORTS);
  const timeRange = readChoice(input.time_range, "time_range", TIME_RANGES);
  if (query) {
    if (query.length > MAX_QUERY_LENGTH) throw new Error(`query 不能超过 ${MAX_QUERY_LENGTH} 个字符。`);
    if (subreddit && !/^\w{2,21}$/.test(subreddit)) throw new Error("subreddit 名称无效。");
    params.query = query;
    if (subreddit) params.subreddit = subreddit;
    if (sort) params.sort = sort;
    if (timeRange) params.time_range = timeRange;
  } else {
    if (!/^https:\/\/(?:redd\.it\/\w+|(?:\w+\.)?reddit\.com\/(?:.+\/)?comments\/\w+)/i.test(url)) {
      throw new Error("url 必须是带 /comments/ 的 Reddit 帖子链接，不支持 /s/ 分享链接。");
    }
    if (subreddit) throw new Error("subreddit 只能和 query 一起使用。");
    params.url = url;
  }

  const { fallback, max } = TARGETS[action];
  const targetCount = input.targetCount ?? fallback;
  if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > max) {
    throw new Error(`targetCount 必须是 1-${max} 的整数。`);
  }
  params.targetCount = targetCount;
  const saveDir = readText(input.save_dir);
  if (saveDir) params.save_dir = saveDir;
  return { action, params };
}

const getRedditHomeUrl = (action) => (Object.hasOwn(TARGETS, String(action || "")) ? REDDIT_HOME_URL : "");

module.exports = { REDDIT_TOOLS, isRedditTool, toRedditRequest, getRedditHomeUrl };
