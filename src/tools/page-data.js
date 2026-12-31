"use strict";

// 把采集结果整理成页面数据。数据来自第三方网站，只保留界面需要的字段并限定类型。

const MAX_PAGE_ITEMS = 50;

/** 平台没有返回的数量保持为空，不当作 0。 */
function toCount(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value) ? value : "";
}

// 页面数据来自第三方网站，只保留界面需要的字段并限定类型，其余一律丢弃。
function normalizeTikTokItem(raw) {
  const item = raw && typeof raw === "object" ? raw : {};
  return {
    id: String(item.id ?? ""),
    title: String(item.title ?? ""),
    author: String(item.author ?? ""),
    likeCount: toCount(item.likeCount),
    commentCount: toCount(item.commentCount),
    shareCount: toCount(item.shareCount),
    playCount: toCount(item.playCount),
    videoUrl: toHttpUrl(item.videoUrl),
  };
}

function searchPage({ query, data, meta, savePath }) {
  return {
    kind: "search",
    query: toText(query),
    items: data.slice(0, MAX_PAGE_ITEMS).map(normalizeTikTokItem),
    total: data.length,
    meta: meta ? { status: String(meta.status || ""), reason: String(meta.reason || "") } : null,
    savePath: String(savePath || "")
  };
}

const MAX_INSIGHT_CLUSTERS = 10;

function toText(value, max = 200) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function toTextList(value, max, maxLength) {
  return Array.isArray(value) ? value.slice(0, max).map((v) => toText(v, maxLength)).filter(Boolean) : [];
}

function normalizeMarketStats(raw) {
  const stats = raw && typeof raw === "object" ? raw : null;
  if (!stats || !toCount(stats.total_results)) return null;
  return {
    totalResults: toCount(stats.total_results),
    avgPrice: toCount(stats.avg_product_price),
    avgSold: toCount(stats.avg_product_sold_count),
  };
}

// 洞察结果体量很大（含评论摘要、封面、证据视频等）：只保留「需求簇」层面的摘要给界面和模型。
function normalizeInsightCluster(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const markets = {};
  for (const [key, field] of [["amazon", "amazon_stats"], ["tiktok", "tiktok_stats"], ["taobao", "taobao_stats"], ["ali1688", "ali_1688_stats"]]) {
    const stats = normalizeMarketStats(c[field]);
    if (stats) markets[key] = stats;
  }
  return {
    productName: toText(c.product_name_cn || c.product_name_en, 80),
    productNameEn: toText(c.product_name_en, 80),
    demand: toText(c.demand_desc_cn || c.demand_desc, 300),
    features: toTextList(c.product_features_cn || c.product_features_en, 5, 80),
    keywords: (Array.isArray(c.demand_keywords_cn) ? c.demand_keywords_cn : []).slice(0, 6)
      .map((k) => ({ keyword: toText(k?.keyword_cn, 40), hot: toCount(k?.hot) })).filter((k) => k.keyword),
    videos: (Array.isArray(c.video_list) ? c.video_list : []).slice(0, 3).map((v) => ({
      title: toText(v?.title, 120),
      likeCount: toCount(v?.like),
      commentCount: toCount(v?.comment),
      shareCount: toCount(v?.share),
      videoUrl: toHttpUrl(v?.video_url),
    })),
    markets,
  };
}

function isLoginError(message) {
  return /sign in to gecho|GECHO_LOGIN_REQUIRED|请先登录/i.test(message);
}

/** 异步任务状态转成页面数据；job 是 Bridge /async-status 的返回。 */
function insightPage(jobId, job) {
  const status = job.status === "completed" || job.status === "error" ? job.status : "running";
  const error = status === "error" ? toText(String(job.error || job.errorMessage || "洞察任务失败。"), 300) : "";
  const clusters = status === "completed" && Array.isArray(job.data) ? job.data : [];
  return {
    kind: "insight",
    jobId,
    status,
    stage: toText(job.stage, 60),
    elapsedSec: job.startTime ? Math.max(0, Math.floor((Date.now() - Number(job.startTime)) / 1000)) : 0,
    query: toText(job.query, 100),
    error,
    loginRequired: status === "error" && (job.errorCode === "GECHO_LOGIN_REQUIRED" || isLoginError(error)),
    savePath: toText(job.savePath || job.anticipatedSavePath, 500),
    clusters: clusters.slice(0, MAX_INSIGHT_CLUSTERS).map(normalizeInsightCluster),
    totalClusters: clusters.length
  };
}

module.exports = { insightPage, searchPage };
