// 本机端口的访问规则。浏览器会如实带上 Origin，网页无法伪造，所以按它区分网页、扩展和本机程序。

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const EXTENSION_ID = /^[a-p]{32}$/;

const headerValue = (req, name) => String(req.headers[name] || "").trim();
const requestOrigin = (req) => headerValue(req, "origin").replace(/\/$/, "");

/** 域名被解析到本机时（DNS 重绑定），Host 仍是攻击者的域名。 */
function isLoopbackHost(host) {
  try {
    return LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname);
  } catch (_e) {
    return false;
  }
}

/** 扩展 ID 转成浏览器发送的来源，格式不对的忽略。 */
const extensionOrigins = (ids) => new Set(ids.filter((id) => EXTENSION_ID.test(id)).map((id) => `chrome-extension://${id}`));

const isExtensionRequest = (req, origins) => isLoopbackHost(headerValue(req, "host")) && origins.has(requestOrigin(req));

/**
 * 返回拒绝原因，允许时返回空字符串。
 * 没有 Origin 的请求来自本机程序（MCP 客户端、脚本），或浏览器里不带 Origin 的 GET，后者靠 Sec-Fetch-Site 识别。
 */
function rejectHttpRequest(req, { pathname, port, websiteOrigins, isWebsitePath, isPublicPage }) {
  if (!isLoopbackHost(headerValue(req, "host"))) return "Host is not allowed";
  const origin = requestOrigin(req);
  if (origin) {
    if (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) return "";
    return websiteOrigins.has(origin) && isWebsitePath(pathname) ? "" : "Origin is not allowed";
  }
  const site = headerValue(req, "sec-fetch-site");
  if (!site || site === "same-origin" || site === "none") return "";
  return req.method === "GET" && isPublicPage(pathname) ? "" : "Cross-site request is not allowed";
}

module.exports = { extensionOrigins, isExtensionRequest, rejectHttpRequest, requestOrigin };
