// 网站流量数据：用于分析独立站和竞品网站。

const HOME = "https://www.semrush.com/website/";
const ACTION = "semrush_website";
const DOMAIN = /^(?=.{4,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/;

const WEBSITE_TOOLS = [
  {
    name: "website_insight",
    description: "获取一个网站的公开流量数据，用于分析独立站和竞品。数据来自 Semrush 公开的网站概览页，不需要账号：月访问量和近 3 个月走势、全球和国家排名、国家分布、设备占比、流量来源和去向、AI 平台流量、竞品网站、热门自然搜索关键词、外链数。所有数字都是平台估算值，不是网站的真实后台数据；小网站可能没有数据。一次查询一个网站。",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "网站域名或网址 (例如: 'gymshark.com')" },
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
  const saveDir = readText(input.save_dir);
  // query 用于结果文件名和任务记录。
  return { action: ACTION, params: { domain, query: domain, targetCount: 1, ...(saveDir ? { save_dir: saveDir } : {}) } };
}

const getWebsiteHomeUrl = (action) => (action === ACTION ? HOME : "");

module.exports = { WEBSITE_TOOLS, isWebsiteTool, toWebsiteRequest, getWebsiteHomeUrl };
