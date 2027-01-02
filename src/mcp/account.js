"use strict";

// Gecho 账号状态与工作台入口。
// 登录发生在官网：官网把令牌同步给浏览器扩展，Bridge 与本服务从不接触令牌，这里只询问「是否已登录」。

const { ensureServiceRunning, getServiceInfo, request, serviceUrl } = require("../service/lifecycle");
const { userActionMessage } = require("../../user-action");

const AUTH_TIMEOUT_MS = 8000;

/** 账号头像所在的域名，页面只能加载名单内的图片。 */
const AVATAR_DOMAINS = ["https://frontend-chrome-tiktok-bucket.tos-cn-beijing.volces.com"];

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

const AUTH_LABEL = {
  logged_in: "Gecho 账号已登录",
  logged_out: "Gecho 账号未登录",
  unsupported: "扩展版本较旧，无法查询登录状态",
  unknown: "登录状态未知"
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

// 服务刚启动时，浏览器里的扩展需要约 10 秒才会重新连上。
const RECONNECT_WINDOW_MS = 20000;
const RECONNECT_WAIT_MS = 12000;

async function waitForReconnect(info) {
  const usedBefore = Boolean(info?.lastConnectedBrowser || info?.extensionOnboarding?.completedAt);
  if (!usedBefore || info.extensionConnected || Date.now() - Number(info.startedAt || 0) > RECONNECT_WINDOW_MS) return info;
  const deadline = Date.now() + RECONNECT_WAIT_MS;
  let current = info;
  while (current && !current.extensionConnected && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    current = await getServiceInfo();
  }
  return current;
}

/** 依次检查 Bridge、扩展、Gecho 账号和平台，只给出最靠前的一步。 */
async function findNextStep({ info, auth, startError }) {
  if (!info) {
    return { code: "start_bridge", message: startError || `连接不上 Bridge（${serviceUrl()}），请确认它正在运行。` };
  }
  if (!info.extensionConnected) {
    const onboarding = await request("/onboarding/status").catch(() => null);
    return {
      code: "connect_extension",
      message: "请打开装有 Gecho 扩展的 Chrome；还没有安装的话，先从应用商店安装。连接后会自动继续。",
      url: String(onboarding?.body?.storeUrl || "")
    };
  }
  const waiting = userActionMessage(info.userAction);
  if (waiting) return { code: "platform_action", message: waiting };
  if (auth.state === "logged_out") {
    return { code: "login_gecho", message: "请登录 Gecho 账号。洞察、TikTok 视频详情和商品详情需要登录，其他采集可以直接使用。", url: auth.loginUrl };
  }
  return { code: "ready", message: "可以开始采集。某个平台需要登录或验证时，会在浏览器里提示。" };
}

/** 监控没有别的提醒渠道，打开 Gecho 时说明最近一天的情况。 */
function describeMonitors(monitors) {
  if (!monitors?.updated && !monitors?.failed) return "";
  const parts = [monitors.updated && `${monitors.updated} 个有更新`, monitors.failed && `${monitors.failed} 个采集失败`].filter(Boolean);
  return `监控：最近一天 ${parts.join("，")}，用 list_monitors 查看。\n`;
}

async function openGecho() {
  let startError = "";
  await ensureServiceRunning().catch((error) => { startError = error.message; });
  const info = startError ? null : await waitForReconnect(await getServiceInfo());
  const bridge = {
    online: Boolean(info),
    extensionConnected: Boolean(info?.extensionConnected),
    browser: info?.lastConnectedBrowser || null,
    version: info?.packageVersion || null
  };
  const auth = await getAuthState(info);
  const nextStep = await findNextStep({ info, auth, startError });
  const status = [
    `Bridge ${bridge.online ? "已运行" : "未运行"}`,
    bridge.online && `浏览器扩展${bridge.extensionConnected ? `已连接（${bridge.browser || "未知浏览器"}）` : "未连接"}`,
    bridge.extensionConnected && AUTH_LABEL[auth.state]
  ].filter(Boolean).join("，");
  const text = `Gecho 工作台：${status}。\n${describeMonitors(info?.monitors)}下一步：${nextStep.message}${nextStep.url ? `\n${nextStep.url}` : ""}`;
  return { content: [{ type: "text", text }], structuredContent: { kind: "status", bridge, auth, nextStep, monitors: info?.monitors || null } };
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

module.exports = { AVATAR_DOMAINS, authStatus, login, loginBlock, openGecho };
