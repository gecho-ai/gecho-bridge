"use strict";

// 本机 Bridge Service（server.js，默认 18793）的最小客户端。
// MCP App 只通过它复用现有「Service → Chrome 扩展」采集链路，不直接碰扩展或 WebSocket。

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:18793";
const PING_TIMEOUT_MS = 1500;
// Bridge 自身同步采集的超时是 600s；这里略早放弃，给宿主留出展示错误的时间。
const SEARCH_TIMEOUT_MS = 300000;

function bridgeUrl() {
  return String(process.env.GECHO_BRIDGE_URL || DEFAULT_BRIDGE_URL).replace(/\/$/, "");
}

function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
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

async function getBridgeStatus() {
  try {
    const res = await fetch(`${bridgeUrl()}/ping`, { signal: AbortSignal.timeout(PING_TIMEOUT_MS) });
    if (!res.ok) return { online: false, extensionConnected: false, browser: null, version: null };
    const info = await res.json();
    return {
      online: info.status === "ok",
      extensionConnected: !!info.extensionConnected,
      browser: info.lastConnectedBrowser || null,
      version: info.packageVersion || null,
    };
  } catch (_error) {
    return { online: false, extensionConnected: false, browser: null, version: null };
  }
}

async function searchTikTok({ query, resultLimit }) {
  let res;
  try {
    res = await fetch(`${bridgeUrl()}/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "tiktok_search", query, targetCount: resultLimit }),
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
  } catch (error) {
    if (error?.name === "TimeoutError") throw new Error("采集超时，请稍后重试或减少条数。");
    throw new Error("无法连接本机 Bridge，请先运行 `npm run server:start`。");
  }

  let body = {};
  try { body = await res.json(); } catch (_error) { /* 非 JSON 响应按失败处理 */ }
  if (!res.ok || body.error) {
    throw new Error(String(body.error || `Bridge 返回 HTTP ${res.status}`));
  }
  if (!Array.isArray(body.data)) {
    throw new Error("Bridge 未返回列表数据。");
  }

  return {
    items: body.data.slice(0, resultLimit).map(normalizeTikTokItem),
    total: body.data.length,
    meta: body.meta && typeof body.meta === "object"
      ? { status: String(body.meta.status || ""), reason: String(body.meta.reason || "") }
      : null,
    savePath: String(body.savePath || ""),
  };
}

const INSIGHT_REQUEST_TIMEOUT_MS = 15000;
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

async function bridgeRequest(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`${bridgeUrl()}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(INSIGHT_REQUEST_TIMEOUT_MS),
    });
  } catch (_error) {
    throw new Error("无法连接本机 Bridge，请先运行 `npm run server:start`。");
  }
  let parsed = {};
  try { parsed = await res.json(); } catch (_error) { /* 非 JSON 响应按失败处理 */ }
  return { status: res.status, ok: res.ok, body: parsed && typeof parsed === "object" ? parsed : {} };
}

// 洞察耗时较长：Bridge 立即返回 jobId，之后用 getInsightStatus 轮询。
async function startInsight({ query }) {
  const { ok, status, body } = await bridgeRequest("/async-action", { method: "POST", body: { action: "tiktok_insight", query } });
  if (!ok || body.error || !body.jobId) throw new Error(String(body.error || `Bridge 返回 HTTP ${status}`));
  return { jobId: String(body.jobId) };
}

async function getInsightStatus(jobId) {
  const { ok, status, body } = await bridgeRequest(`/async-status?jobId=${encodeURIComponent(jobId)}`);
  if (status === 404) throw new Error("找不到该洞察任务（Bridge 可能已重启），请重新发起。");
  if (!ok) throw new Error(String(body.error || `Bridge 返回 HTTP ${status}`));

  const state = body.status === "completed" || body.status === "error" ? body.status : "running";
  const error = state === "error" ? toText(String(body.error || "洞察任务失败。"), 300) : "";
  const result = {
    jobId,
    status: state,
    stage: toText(body.stage, 60),
    elapsedSec: body.startTime ? Math.max(0, Math.floor((Date.now() - Number(body.startTime)) / 1000)) : 0,
    query: toText(body.query, 100),
    error,
    loginRequired: state === "error" && isLoginError(error),
    savePath: toText(body.savePath || body.anticipatedSavePath, 500),
    clusters: [],
  };
  if (state === "completed") {
    result.clusters = (Array.isArray(body.data) ? body.data : []).slice(0, MAX_INSIGHT_CLUSTERS).map(normalizeInsightCluster);
    result.totalClusters = Array.isArray(body.data) ? body.data.length : 0;
  }
  return result;
}

const AUTH_TIMEOUT_MS = 8000;

function webUrl() {
  return String(process.env.GECHO_WEB_URL || "https://gecho.ai").replace(/\/$/, "");
}

// 登录发生在官网：官网把令牌同步给浏览器扩展，Bridge 与本服务从不接触令牌。
// 这里只向扩展询问「是否已登录」，得到 logged_in / logged_out / unsupported（扩展版本过旧）/ offline / unknown。
async function getAuthState() {
  const loginUrl = webUrl();
  const base = { state: "unknown", loggedIn: false, avatarUrl: "", loginUrl };

  // 扩展未连接时直接返回：向 Bridge 发动作可能触发它去拉起浏览器，状态查询不应有这种副作用。
  const bridgeStatus = await getBridgeStatus();
  if (!bridgeStatus.online || !bridgeStatus.extensionConnected) return { ...base, state: "offline" };

  let res;
  try {
    res = await fetch(`${bridgeUrl()}/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get_auth_state" }),
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
  } catch (_error) {
    return base;
  }
  let body = {};
  try { body = await res.json(); } catch (_error) { /* 按未知处理 */ }

  if (!res.ok || body.error) {
    // 旧版扩展不认识这个动作：不能据此判断登录状态，让界面退回「失败后再提示登录」。
    return /unsupported bridge action|ACTION_UNSUPPORTED/i.test(String(body.error || ""))
      ? { ...base, state: "unsupported" } : base;
  }
  const data = body.data && typeof body.data === "object" && !Array.isArray(body.data) ? body.data : {};
  if (typeof data.loggedIn !== "boolean") return base;
  return {
    ...base,
    state: data.loggedIn ? "logged_in" : "logged_out",
    loggedIn: data.loggedIn,
    avatarUrl: /^https:\/\//.test(String(data.avatarUrl || "")) ? String(data.avatarUrl) : "",
  };
}

module.exports = { getBridgeStatus, searchTikTok, normalizeTikTokItem, startInsight, getInsightStatus, normalizeInsightCluster, getAuthState };
