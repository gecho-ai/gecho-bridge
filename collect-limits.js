// 采集数量和时长的统一上限，与插件 src/collector/collectBudget.ts 保持一致。

const MAX_TARGET_COUNT = 1000;
const MAX_AMAZON_SEARCH_PAGES = 20;
/** 每页商品数随页面布局变化，按较少的一页估算，多出的部分由插件截掉。 */
const AMAZON_ITEMS_PER_PAGE = 16;

/** 后台任务里单个采集的最长时间。 */
const JOB_COLLECT_LIMIT_MS = 25 * 60_000;
const RESULT_GRACE_MS = 60_000;

/** 直接透传给插件的工具没有单独校验参数，这里挡住明显无效的数量。 */
function checkCount(value, name, { min = 1, max = MAX_TARGET_COUNT } = {}) {
  if (value === undefined || value === null) return undefined;
  const count = typeof value === "string" && value.trim() ? Number(value) : value;
  if (!Number.isInteger(count) || count < min || count > max) throw new Error(`${name} 必须是 ${min}-${max} 的整数。`);
  return count;
}

/** 视频评论数可以是 0，表示只要详情。 */
const COUNT_RANGES = {
  tiktok_search: {}, tiktok_influencer: {}, tiktok_shop_search: {}, x_search: {}, x_post_detail: {}, amazon_reviews: {},
  tiktok_video: { min: 0 }
};

function withCheckedCounts(toolName, args) {
  if (!args || typeof args !== "object") return args;
  if (toolName === "amazon_search") return toAmazonSearchParams(args);
  if (!Object.hasOwn(COUNT_RANGES, toolName)) return args;
  const targetCount = checkCount(args.targetCount, "targetCount", COUNT_RANGES[toolName]);
  return targetCount === undefined ? args : { ...args, targetCount };
}

/** 插件按页采集；传商品数时换算成页数，并告诉插件够了就停。 */
function toAmazonSearchParams({ targetCount, ...args }) {
  const items = checkCount(targetCount, "targetCount");
  const pages = checkCount(args.targetPages, "targetPages", { max: MAX_AMAZON_SEARCH_PAGES });
  if (items === undefined) return { ...args, ...(pages ? { targetPages: pages } : {}) };
  return { ...args, targetPages: pages ?? Math.min(MAX_AMAZON_SEARCH_PAGES, Math.ceil(items / AMAZON_ITEMS_PER_PAGE)), itemLimit: items };
}

module.exports = { MAX_TARGET_COUNT, MAX_AMAZON_SEARCH_PAGES, JOB_COLLECT_LIMIT_MS, RESULT_GRACE_MS, withCheckedCounts };
