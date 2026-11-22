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

module.exports = { getBridgeStatus, searchTikTok, normalizeTikTokItem };
