// 批量采集：同一个工具、多个目标，由 Bridge 控制同时进行的数量，每个目标是一次独立采集。

const { partialHint } = require("./partial-hint");
const { resultIdOf } = require("./src/results/store");

const MAX_TARGETS = 50;
const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 4;
/** 错开启动，避免几个页面在同一瞬间打开。 */
const START_GAP_MS = 1500;
const POLL_MS = 1000;

const TARGET_FIELDS = {
  tiktok_video: "url",
  tiktok_influencer: "uniqueId",
  tiktok_product: "product_url",
  tiktok_search: "query",
  tiktok_shop_search: "query",
  x_search: "query",
  x_post_detail: "url",
  amazon_search: "query",
  amazon_product: "product_url",
  amazon_reviews: "product_url",
  ecommerce_search: "query",
  ecommerce_product: "product_url",
  ecommerce_reviews: "product_url",
  // 链接当作单帖或单个视频，其他当作关键词。
  community_collect: (target) => (/^https?:\/\//i.test(target) ? "url" : "query"),
  website_insight: "domain"
};
/** 插件对这两个工具只保存一份状态，只能逐个进行。 */
const ONE_AT_A_TIME = new Set(["amazon_search", "tiktok_product"]);
/** 这些原因会影响后面所有目标，继续只会重复失败。 */
const STOP_CODES = /LOGIN_REQUIRED|VERIFICATION_REQUIRED|CHECKPOINT_REQUIRED|(?:^| )BLOCKED$|NETWORK_UNREACHABLE|REGION_(?:UNAVAILABLE|BLOCKED|RESTRICTED)|RATE_LIMIT|CONNECTION_LOST/;

/** 单个视频也可能出现，连续两次才说明整个账号或网络被临时限制。 */
const COMMENTS_RESTRICTED = "COMMENTS_RESTRICTED";
const RESTRICTED_LIMIT = 2;

const BATCH_TOOLS = [
  {
    name: "batch_collect",
    description: "一次采集多个目标，例如多个 TikTok 视频的详情和评论、多个商品的详情、多个关键词的搜索。会在用户浏览器里同时打开几个窗口并行采集，比逐个调用快。立即返回 job_id，用 check_insight_status 查询进度和结果。需要采集的数量很大（例如单个视频 500 条以上评论）、担心单次调用超时，也可以用它只传一个目标。只想要 TikTok 视频的播放页信息、不要评论时，在 args 里传 targetCount: 0，会快很多。某个目标遇到登录或验证时，会暂停开始新的目标并提示用户处理；用户没有处理时停止剩余目标。采集期间请用户不要最小化或完全遮住采集窗口。",
    inputSchema: {
      type: "object",
      properties: {
        tool: { type: "string", enum: Object.keys(TARGET_FIELDS), description: "对每个目标执行的工具" },
        targets: { type: "array", minItems: 1, maxItems: MAX_TARGETS, items: { type: "string", minLength: 1 }, description: `目标列表，最多 ${MAX_TARGETS} 个：链接、关键词、达人用户名或域名，按 tool 的主要参数填写` },
        args: { type: "object", description: "每个目标共用的其他参数，与 tool 本身的参数相同，例如 { \"targetCount\": 100 } 或 { \"platform\": \"etsy\" }" },
        concurrency: { type: "integer", minimum: 1, maximum: MAX_CONCURRENCY, default: DEFAULT_CONCURRENCY, description: `同时进行的数量，默认 ${DEFAULT_CONCURRENCY}，最多 ${MAX_CONCURRENCY}。越大越快，也越容易触发平台验证；amazon_search 和 tiktok_product 固定逐个进行` },
        save_dir: { type: "string", description: "可选的保存目录绝对路径" }
      },
      required: ["tool", "targets"],
      additionalProperties: false
    }
  }
];

/** 工具允许的并行数量。 */
const allowedConcurrency = (tool, concurrency) => (ONE_AT_A_TIME.has(tool) ? 1 : concurrency);

const isBatchTool = (toolName) => toolName === "batch_collect";

/**
 * toRequest 是单个工具的参数转换；任何一个目标无效都直接报错，不打开浏览器。
 * argumentNames 返回工具支持的参数名：写错的参数若被忽略，会按默认数量采集。
 */
function toBatchRequest(input, toRequest, argumentNames) {
  const { tool, targets, args, concurrency = DEFAULT_CONCURRENCY, save_dir: saveDir } = input && typeof input === "object" ? input : {};
  if (!Object.hasOwn(TARGET_FIELDS, tool || "")) throw new Error(`tool 必须是 ${Object.keys(TARGET_FIELDS).join("、")} 之一。`);
  const names = Array.isArray(targets) ? [...new Set(targets.map((target) => String(target ?? "").trim()).filter(Boolean))] : [];
  if (!names.length || names.length > MAX_TARGETS) throw new Error(`targets 必须是 1-${MAX_TARGETS} 个目标。`);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) throw new Error(`concurrency 必须是 1-${MAX_CONCURRENCY} 的整数。`);
  if (args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args))) throw new Error("args 必须是对象。");
  const known = argumentNames?.(tool);
  const unknown = known ? Object.keys(args || {}).filter((name) => !known.includes(name)) : [];
  if (unknown.length) throw new Error(`${tool} 不支持参数 ${unknown.join("、")}，可用参数：${known.join("、")}。`);

  const field = TARGET_FIELDS[tool];
  const items = names.map((target) => {
    const shared = { ...args };
    delete shared.save_dir;
    try {
      return { target, ...toRequest(tool, { ...shared, [typeof field === "function" ? field(target) : field]: target }) };
    } catch (error) {
      throw new Error(`目标 ${target}：${error.message}`);
    }
  });
  return {
    action: "batch_collect",
    params: { tool, items, concurrency: allowedConcurrency(tool, concurrency), ...(saveDir ? { save_dir: saveDir } : {}) }
  };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 依次开始每个目标，最多同时进行 concurrency 个。
 * runItem(item, slot) 返回单个目标的结果；isWaitingUser 为真时不开始新的目标。
 */
async function runBatch({ items, concurrency, runItem, isWaitingUser = () => false, onUpdate = () => {}, startGapMs = START_GAP_MS, pollMs = POLL_MS }) {
  const results = items.map(({ target }) => ({ target, status: "skipped" }));
  let next = 0;
  let lastStart = 0;
  let stopCode = "";
  let restricted = 0;

  const worker = async (slot) => {
    for (;;) {
      while (!stopCode && isWaitingUser()) await wait(pollMs);
      if (stopCode || next >= items.length) return;
      const index = next++;
      const startAt = Math.max(Date.now(), lastStart + startGapMs);
      lastStart = startAt;
      if (startAt > Date.now()) await wait(startAt - Date.now());
      if (stopCode) return;
      const startedAt = Date.now();
      let result;
      try {
        result = await runItem(items[index], slot);
      } catch (error) {
        result = { status: "failed", errorCode: "BATCH_ITEM_FAILED", errorMessage: error.message };
      }
      results[index] = { target: items[index].target, ...result, elapsedMs: Date.now() - startedAt };
      if (result.status !== "ok" && STOP_CODES.test(`${result.errorCode || ""} ${String(result.reason || "").toUpperCase()}`)) {
        stopCode ||= result.errorCode || String(result.reason).toUpperCase();
      }
      restricted = result.reason === COMMENTS_RESTRICTED ? restricted + 1 : 0;
      if (restricted >= RESTRICTED_LIMIT) stopCode ||= COMMENTS_RESTRICTED;
      onUpdate(results);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, (_, slot) => worker(slot)));
  return { results, stopCode };
}

/** 插件返回的结果转成批量任务里的一项。 */
function toBatchItemResult({ data, meta, errorCode, errorMessage }) {
  const items = Array.isArray(data) ? data : [];
  const usable = items.filter((item) => item && item.error !== true);
  if (!usable.length) {
    const empty = meta?.status === "empty";
    return { status: empty ? "ok" : "failed", count: 0, ...(empty ? { reason: "no_result" } : { errorCode: errorCode || "NO_DATA", errorMessage: errorMessage || meta?.reason || "" }) };
  }
  const { comment_list: comments, comment_count: pageComments } = usable.length === 1 ? usable[0] : {};
  return {
    status: meta?.status === "partial" ? "partial" : "ok",
    count: usable.length,
    ...(Array.isArray(comments) ? { commentCount: comments.length, ...(pageComments > comments.length ? { pageCommentCount: pageComments } : {}) } : {}),
    ...(meta?.reason ? { reason: meta.reason } : {}),
    ...(meta?.pageHiddenMs ? { pageHiddenMs: meta.pageHiddenMs } : {}),
    data: usable
  };
}

const countStatus = (results, status) => results.filter((item) => item.status === status).length;

function batchMeta({ results, stopCode }) {
  const [ok, partial, failed, skipped] = ["ok", "partial", "failed", "skipped"].map((status) => countStatus(results, status));
  return {
    status: ok === results.length ? "ok" : "partial",
    ...(stopCode ? { reason: `stopped_${stopCode.toLowerCase()}` } : failed ? { reason: "some_targets_failed" } : partial ? { reason: "some_targets_partial" } : {}),
    count: ok + partial, targetCount: results.length, ok, partial, failed, skipped
  };
}

const PREVIEW_ITEMS = 3;
const PREVIEW_LENGTH = 1200;

/** 完整数据在文件里；对话中每个目标只给一行状态和少量内容。 */
function describeBatch(results, savePath) {
  const lines = results.map((item, index) => {
    const amount = item.count === undefined ? "" : `，${item.count} 条`;
    const comments = item.commentCount === undefined ? "" : `，评论 ${item.commentCount} 条${item.pageCommentCount ? `（页面显示共 ${item.pageCommentCount} 条）` : ""}`;
    const reason = item.errorCode || item.reason;
    const resultId = item.historyPath ? `，结果编号 ${resultIdOf(item.historyPath)}` : "";
    return `${index + 1}. ${item.target}：${item.status}${amount}${comments}${reason && item.status !== "ok" ? `（${reason}）` : ""}${resultId}`;
  });
  const hints = [...new Set(results.map((item) => partialHint(item)).filter(Boolean))];
  const samples = results.filter((item) => item.data?.length).slice(0, PREVIEW_ITEMS)
    .map((item) => `${item.target}\n${JSON.stringify(item.data[0], null, 2).slice(0, PREVIEW_LENGTH)}`);
  return `${lines.join("\n")}\n${hints.length ? `\n${hints.join("")}` : ""}${savePath ? `\n📂 完整数据: ${savePath}\n` : ""}${results.some((item) => item.historyPath) ? "用 get_result 传结果编号读取单个目标的完整内容。\n" : ""}${samples.length ? `\n部分内容（已截断）：\n${samples.join("\n\n")}` : ""}`;
}

module.exports = { BATCH_TOOLS, allowedConcurrency, isBatchTool, toBatchRequest, runBatch, toBatchItemResult, batchMeta, describeBatch };
