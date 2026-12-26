// 网站流量数据：用于分析独立站和竞品网站。

const SOURCES = {
  semrush: { action: "semrush_website", home: "https://www.semrush.com/website/" },
  ahrefs: { action: "ahrefs_website", home: "https://ahrefs.com/traffic-checker/" }
};
const DOMAIN = /^(?=.{4,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/;

const WEBSITE_TOOLS = [
  {
    name: "website_insight",
    description: "获取一个网站的公开流量数据，用于分析独立站和竞品。source=semrush（默认）读取公开的网站概览页，不需要账号，全自动：月访问量和近 3 个月走势、全球和国家排名、国家分布、设备占比、流量来源和去向、AI 平台流量、竞品网站、热门自然搜索关键词、外链数。source=ahrefs 读取免费流量查询：月访问量、独立访客、页面浏览量及变化、主要渠道（含付费社媒）的访问量和占比、前几个国家的名称；每次查询都需要用户在浏览器里完成人机验证并点“Check traffic”（最多等约 4 分钟），只在用户指定 Ahrefs 或需要独立访客、渠道数据时使用。所有数字都是平台估算值，不是网站的真实后台数据；小网站可能没有数据。一次查询一个网站。",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "网站域名或网址 (例如: 'gymshark.com')" },
        source: { type: "string", enum: Object.keys(SOURCES), description: "数据来源，默认 semrush" },
        save_dir: { type: "string", description: "可选的保存目录绝对路径" }
      },
      required: ["domain"],
      additionalProperties: false
    }
  }
];

const isWebsiteTool = (toolName) => toolName === "website_insight";
const readText = (value) => (typeof value === "string" ? value.trim() : "");

function readDomain(value) {
  const text = readText(value);
  let domain = "";
  try {
    domain = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./, "");
  } catch (_e) {}
  if (!DOMAIN.test(domain)) throw new Error("domain 必须是网站域名，例如 gymshark.com。");
  return domain;
}

function toWebsiteRequest(args) {
  const input = args && typeof args === "object" ? args : {};
  const domain = readDomain(input.domain);
  const source = readText(input.source) || "semrush";
  if (!Object.hasOwn(SOURCES, source)) throw new Error(`source 必须是 ${Object.keys(SOURCES).join(" 或 ")}。`);
  const saveDir = readText(input.save_dir);
  // query 用于结果文件名和任务记录。
  return { action: SOURCES[source].action, params: { domain, query: domain, targetCount: 1, ...(saveDir ? { save_dir: saveDir } : {}) } };
}

const getWebsiteHomeUrl = (action) => Object.values(SOURCES).find((source) => source.action === action)?.home || "";

module.exports = { WEBSITE_TOOLS, isWebsiteTool, toWebsiteRequest, getWebsiteHomeUrl };
