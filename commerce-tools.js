// 电商平台采集工具：平台是参数，不为每个平台单独注册工具（控制工具总数）。
// 扩展侧的动作名仍是 `${platform}_${kind}`，这里负责工具定义、参数校验和映射。

const { RETAIL_PLATFORMS, RETAIL_NAMES, REVIEW_NAMES, SEARCH_ONLY_NAMES, RETAIL_GUIDE, assertRetailKind } = require("./retail-platforms");

const PLATFORMS = {
  taobao: { label: "淘宝/天猫", home: "https://www.taobao.com/" },
  1688: { label: "1688", home: "https://www.1688.com/" },
  ozon: { label: "Ozon", home: "https://www.ozon.ru/", countries: ["RU"] },
  shopee: {
    label: "Shopee",
    home: "https://shopee.sg/",
    countries: ["SG", "MY", "PH", "TH", "ID", "VN", "TW", "BR"]
  },
  mercadolibre: {
    label: "美客多",
    home: "https://www.mercadolibre.com.mx/",
    countries: ["MX", "BR", "AR", "CO", "CL", "PE", "UY"]
  },
  etsy: { label: "Etsy", home: "https://www.etsy.com/" },
  walmart: { label: "Walmart", home: "https://www.walmart.com/" },
  lazada: {
    label: "Lazada",
    home: "https://www.lazada.sg/",
    countries: ["SG", "MY", "PH", "TH", "ID", "VN"]
  },
  ...RETAIL_PLATFORMS
};
// 1688 是整数形式的键，Object.keys 会把它排到最前；这里固定展示顺序。
const PLATFORM_NAMES = ["taobao", "1688", "ozon", "shopee", "mercadolibre", "etsy", "walmart", "lazada", ...RETAIL_NAMES];
const COUNTRIES = [...new Set(PLATFORM_NAMES.flatMap((name) => PLATFORMS[name].countries || []))];

const DEFAULT_TARGET_COUNT = 20;
const { MAX_TARGET_COUNT } = require("./collect-limits");
const MAX_QUERY_LENGTH = 200;

const COMMON_NOTE = "支持 taobao（含天猫）、1688、ozon、shopee、mercadolibre（美客多）、etsy、walmart（美国站）、lazada，以及各国零售平台（见 platform 参数）；Amazon 和 TikTok Shop 请用各自的专用工具。只返回用户浏览器当前可见的内容，遇到登录或人机验证时会暂停，并在浏览器里提示用户手动处理（最多约 4 分钟），完成后自动继续；如果返回 LOGIN_REQUIRED 或 VERIFICATION_REQUIRED，请让用户在已打开的标签页完成后再重试。";

const platformProperty = {
  type: "string",
  enum: PLATFORM_NAMES,
  description: `电商平台。天猫商品使用 taobao。各国零售平台：${RETAIL_GUIDE}。`
};
const productUrlProperty = {
  type: "string",
  description: "商品详情页完整 https 链接，优先使用 ecommerce_search 返回的 productUrl；不支持短链和分享口令。taobao 和 1688 也接受数字商品 ID。"
};
const saveDirProperty = { type: "string", description: "可选的保存目录绝对路径" };

function targetCountProperty(description) {
  return { type: "integer", minimum: 1, maximum: MAX_TARGET_COUNT, default: DEFAULT_TARGET_COUNT, description };
}

const TOOL_KINDS = {
  ecommerce_search: "search",
  ecommerce_product: "product",
  ecommerce_reviews: "reviews"
};

const COMMERCE_TOOLS = [
  {
    name: "ecommerce_search",
    description: `在指定电商平台搜索商品，返回标题、价格、销量、店铺和商品链接。etsy 会自动翻页，并标明是否广告；walmart 会自动翻页，并返回近期购买热度和是否广告；taobao 和 1688 会自动翻页，用 sponsored 标明推广商品（占比可能很高，分析热度时注意区分）；mercadolibre 会自动翻页；各国零售平台在页面有“下一页”链接时翻页，否则只返回首页。${COMMON_NOTE}`,
    inputSchema: {
      type: "object",
      properties: {
        platform: platformProperty,
        query: {
          type: "string", minLength: 1, maxLength: MAX_QUERY_LENGTH,
          description: "搜索关键词，请使用目标站点的当地语言 (例如: Ozon 用 'термокружка')"
        },
        country: {
          type: "string",
          enum: COUNTRIES,
          description: `站点国家，仅 shopee、lazada、mercadolibre、falabella、ozon 可用。shopee: ${PLATFORMS.shopee.countries.join("、")}，默认 SG；lazada: ${PLATFORMS.lazada.countries.join("、")}，默认 SG；mercadolibre: ${PLATFORMS.mercadolibre.countries.join("、")}，默认 MX；falabella: ${PLATFORMS.falabella.countries.join("、")}，默认 CL；ozon 只有 RU。`
        },
        targetCount: targetCountProperty("期望返回的商品数量，默认 20，最多 1000"),
        save_dir: saveDirProperty
      },
      required: ["platform", "query"],
      additionalProperties: false
    }
  },
  {
    name: "ecommerce_product",
    description: `获取指定电商平台的单个商品详情（价格、图片、规格、评分等，1688 另有起订量、阶梯价和供应商信息，etsy 另有近期购买热度和店铺销量，walmart 另有星级分布和评价主题）。${SEARCH_ONLY_NAMES.join("、")} 只支持搜索。${COMMON_NOTE}`,
    inputSchema: {
      type: "object",
      properties: { platform: platformProperty, product_url: productUrlProperty, save_dir: saveDirProperty },
      required: ["platform", "product_url"],
      additionalProperties: false
    }
  },
  {
    name: "ecommerce_reviews",
    description: `采集指定电商平台的商品评价（正文、评分、规格、图片）。各国零售平台中只有 ${REVIEW_NAMES.join("、")} 支持评价；rakuten 的 product_url 要传搜索或详情结果里的 reviewUrl。${COMMON_NOTE}`,
    inputSchema: {
      type: "object",
      properties: {
        platform: platformProperty,
        product_url: productUrlProperty,
        targetCount: targetCountProperty("期望返回的评价数量，默认 20，最多 1000"),
        save_dir: saveDirProperty
      },
      required: ["platform", "product_url"],
      additionalProperties: false
    }
  }
];

function isCommerceTool(toolName) {
  return Object.prototype.hasOwnProperty.call(TOOL_KINDS, toolName);
}

function requireText(value, name) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new Error(`${name} 不能为空。`);
  return text;
}

// 宿主不保证按 JSON Schema 校验参数，这里再校验一次，避免无效请求拉起浏览器。
function toCommerceRequest(toolName, args) {
  const kind = TOOL_KINDS[toolName];
  const input = args && typeof args === "object" ? args : {};
  const platform = String(input.platform ?? "").trim().toLowerCase();
  if (!PLATFORM_NAMES.includes(platform)) {
    throw new Error(`platform 必须是 ${PLATFORM_NAMES.join("、")} 之一。`);
  }

  assertRetailKind(platform, kind);

  const params = {};
  if (kind === "search") {
    params.query = requireText(input.query, "query");
    if (params.query.length > MAX_QUERY_LENGTH) throw new Error(`query 不能超过 ${MAX_QUERY_LENGTH} 个字符。`);
    if (input.country !== undefined && input.country !== null && input.country !== "") {
      const country = String(input.country).trim().toUpperCase();
      const countries = PLATFORMS[platform].countries;
      if (!countries) throw new Error(`${PLATFORMS[platform].label}不支持 country 参数。`);
      if (!countries.includes(country)) {
        throw new Error(`${PLATFORMS[platform].label}的 country 必须是 ${countries.join("、")} 之一。`);
      }
      params.country = country;
    }
  } else {
    params.product_url = requireText(input.product_url, "product_url");
  }

  if (kind !== "product") {
    const targetCount = input.targetCount ?? DEFAULT_TARGET_COUNT;
    if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > MAX_TARGET_COUNT) {
      throw new Error(`targetCount 必须是 1-${MAX_TARGET_COUNT} 的整数。`);
    }
    params.targetCount = targetCount;
  }
  if (typeof input.save_dir === "string" && input.save_dir.trim()) params.save_dir = input.save_dir.trim();
  return { action: `${platform}_${kind}`, params };
}

// 需要拉起浏览器时先打开对应平台首页；非电商动作返回空字符串。
function getCommerceHomeUrl(action) {
  const match = /^([a-z0-9]+)_(?:search|product|reviews)$/.exec(String(action || ""));
  return match && PLATFORM_NAMES.includes(match[1]) ? PLATFORMS[match[1]].home : "";
}

module.exports = { COMMERCE_TOOLS, isCommerceTool, toCommerceRequest, getCommerceHomeUrl };
