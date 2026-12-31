"use strict";

// Gecho 账号状态与工作台入口。
// 登录发生在官网：官网把令牌同步给浏览器扩展，Bridge 与本服务从不接触令牌，这里只询问「是否已登录」。

const { getServiceInfo, request } = require("./service-client");

const AUTH_TIMEOUT_MS = 8000;

const webUrl = () => String(process["env"].GECHO_WEB_URL || "https://gecho.ai").replace(/\/$/, "");

/** 返回 logged_in / logged_out / unsupported（扩展版本较旧）/ offline / unknown。 */
async function getAuthState(info) {
  const base = { state: "unknown", loggedIn: false, avatarUrl: "", loginUrl: webUrl() };
  // 扩展未连接时直接返回：向 Bridge 发动作可能让它拉起浏览器，查状态不应有这种副作用。
  const service = info === undefined ? await getServiceInfo() : info;
  if (!service?.extensionConnected) return { ...base, state: "offline" };

  const response = await request("/search", { method: "POST", body: { action: "get_auth_state" }, timeoutMs: AUTH_TIMEOUT_MS }).catch(() => null);
  if (!response) return base;
  if (!response.ok || response.body.error) {
    // 旧版扩展不认识这个动作，不能据此判断登录状态。
    return /unsupported bridge action|ACTION_UNSUPPORTED/i.test(String(response.body.error || ""))
      ? { ...base, state: "unsupported" } : base;
  }
  const { data } = response.body;
  if (typeof data?.loggedIn !== "boolean") return base;
  return {
    ...base,
    state: data.loggedIn ? "logged_in" : "logged_out",
    loggedIn: data.loggedIn,
    avatarUrl: /^https:\/\//.test(String(data.avatarUrl || "")) ? String(data.avatarUrl) : ""
  };
}

const AUTH_SUMMARY = {
  logged_in: "Gecho 账号已登录。",
  logged_out: "Gecho 账号未登录，洞察、TikTok 视频详情和商品详情需要登录，请使用 gecho_login。",
  unsupported: "无法查询登录状态（扩展版本较旧，请更新扩展）。",
  offline: "浏览器扩展未连接，无法查询登录状态。",
  unknown: "登录状态未知。"
};

// 扩展会拒绝这些采集，洞察由后端完成，也需要账号。其余采集不登录也能用，不拦截。
const LOGIN_TOOLS = new Set(["tiktok_insight", "tiktok_video", "tiktok_product"]);

/** 只在确认未登录时拦下，免得白白打开网页；状态未知时放行，由扩展决定。 */
async function loginBlock(toolName) {
  if (!LOGIN_TOOLS.has(toolName)) return null;
  const auth = await getAuthState();
  if (auth.state !== "logged_out") return null;
  return {
    content: [{ type: "text", text: `❌ Gecho 账号未登录，无法执行 ${toolName}。请用户在浏览器打开 ${auth.loginUrl} 登录，完成后重试。` }],
    structuredContent: { kind: "auth", ...auth, loginRequired: true },
    isError: true
  };
}

async function openGecho() {
  const info = await getServiceInfo();
  const bridge = {
    online: info?.status === "ok",
    extensionConnected: Boolean(info?.extensionConnected),
    browser: info?.lastConnectedBrowser || null,
    version: info?.packageVersion || null
  };
  const auth = await getAuthState(info);
  const text = !bridge.online
    ? "Gecho 工作台已打开，但本机 Bridge 未运行。"
    : bridge.extensionConnected
      ? `Gecho 工作台已打开，浏览器扩展已连接（${bridge.browser || "未知浏览器"}）。${AUTH_SUMMARY[auth.state]}`
      : "Gecho 工作台已打开，Bridge 已运行，但浏览器扩展尚未连接。";
  return { content: [{ type: "text", text }], structuredContent: { kind: "status", bridge, auth } };
}

async function authStatus() {
  const auth = await getAuthState();
  return { content: [{ type: "text", text: AUTH_SUMMARY[auth.state] }], structuredContent: { kind: "auth", ...auth } };
}

async function login() {
  const auth = await getAuthState();
  if (auth.state === "logged_in") {
    return { content: [{ type: "text", text: "Gecho 账号已登录，无需重复登录。" }], structuredContent: { kind: "auth", ...auth } };
  }
  return {
    content: [{
      type: "text",
      text: `请用户在浏览器打开 ${auth.loginUrl} 并登录 Gecho（Google 或微信扫码）。登录后浏览器扩展会自动同步，可再次调用 gecho_login 确认。`
    }],
    structuredContent: { kind: "auth", ...auth, loginRequested: true }
  };
}

module.exports = { authStatus, login, loginBlock, openGecho };
