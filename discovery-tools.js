// TikTok、Amazon 的选品和找达人场景：合成一个工具，用 scene 区分（控制工具总数）。

const { MAX_TARGET_COUNT } = require("./collect-limits");

const RANKINGS = ["bestsellers", "new_releases", "most_wished_for", "most_gifted"];
const MARKETPLACES = ["US", "UK", "DE", "JP", "IN"];
const CATEGORY = /^[a-z][a-z\d-]{1,40}(?:\/\d{3,15})?$/;
const SHOP_CATEGORY_URL = /^https:\/\/shop\.tiktok\.com\/[a-z]{2}\/c\/[^/?#]+\/\d+\/?(?:[?#]|$)/i;
const TIKTOK = "https://www.tiktok.com/";
const AMAZON = "https://www.amazon.com/";

const SCENES = {
  tiktok_hashtag: { home: TIKTOK, fallback: 30, max: MAX_TARGET_COUNT },
  tiktok_creator_search: { home: TIKTOK, fallback: 20, max: 500 },
  tiktok_creator_profile: { home: TIKTOK, fallback: 1, max: 1 },
  tiktok_shop_category: { home: "https://shop.tiktok.com/", fallback: 30, max: MAX_TARGET_COUNT },
  amazon_ranking: { home: AMAZON, fallback: 50, max: 50 }
};
const SCENE_NAMES = Object.keys(SCENES);

const DISCOVERY_TOOLS = [
  {
    name: "market_discovery",
    description: "选品和找达人。scene=tiktok_hashtag：传 query（话题，不带 #），返回话题下的视频和播放、互动数。scene=tiktok_creator_search：传 query（关键词），返回达人列表（粉丝数、获赞数）。scene=tiktok_creator_profile：传 query（达人用户名），返回粉丝、获赞、作品数、简介、外链；要看达人的视频请用 tiktok_influencer。scene=tiktok_shop_category：传 url（TikTok Shop 分类页链接），返回该分类的商品、价格和销量。scene=amazon_ranking：传 category，返回榜单商品的排名、价格、评分和评价数，ranking 选择榜单类型。只读取用户浏览器当前可见的内容；遇到人机验证会暂停并提示用户手动完成，完成后自动继续。",
    inputSchema: {
      type: "object",
      properties: {
        scene: { type: "string", enum: SCENE_NAMES, description: "场景" },
        query: { type: "string", minLength: 1, maxLength: 200, description: "话题、关键词或达人用户名，按 scene 填写" },
        url: { type: "string", description: "仅 tiktok_shop_category：分类页链接 (例如: 'https://shop.tiktok.com/us/c/skincare/848776')" },
        category: { type: "string", description: "仅 amazon_ranking：榜单网址里的分类标识，例如 kitchen、beauty、electronics、home-garden、toys-and-games、pet-supplies、sporting-goods、fashion、office-products、baby-products；子分类写成 'kitchen/289913'" },
        ranking: { type: "string", enum: RANKINGS, description: "仅 amazon_ranking：畅销、新品、心愿单、礼品榜，默认 bestsellers" },
        marketplace: { type: "string", enum: MARKETPLACES, description: "仅 amazon_ranking：站点，默认 US" },
        page: { type: "integer", minimum: 1, maximum: 2, description: "仅 amazon_ranking：每页 50 名，默认 1" },
        targetCount: { type: "integer", minimum: 1, maximum: MAX_TARGET_COUNT, description: "结果数；话题和分类默认 30、最多 1000，找达人默认 20、最多 500，榜单每页最多 50" },
        save_dir: { type: "string", description: "可选的保存目录绝对路径" }
      },
      required: ["scene"],
      additionalProperties: false
    }
  }
];

const isDiscoveryTool = (toolName) => toolName === "market_discovery";
const readText = (value) => (typeof value === "string" ? value.trim() : "");

function readChoice(value, name, choices, fallback) {
  const choice = readText(value) || fallback;
  if (!choices.includes(choice)) throw new Error(`${name} 必须是 ${choices.join("、")} 之一。`);
  return choice;
}

function readTarget(scene, input) {
  if (scene === "amazon_ranking") {
    const category = readText(input.category).toLowerCase();
    if (!CATEGORY.test(category)) throw new Error("amazon_ranking 必须传 category，例如 kitchen 或 kitchen/289913。");
    const ranking = readChoice(input.ranking, "ranking", RANKINGS, "bestsellers");
    const marketplace = readChoice(readText(input.marketplace).toUpperCase(), "marketplace", MARKETPLACES, "US");
    const page = input.page ?? 1;
    if (page !== 1 && page !== 2) throw new Error("page 必须是 1 或 2。");
    // query 用于结果文件名和任务记录。
    return { category, ranking, marketplace, page, query: `${marketplace} ${ranking} ${category} p${page}` };
  }
  if (scene === "tiktok_shop_category") {
    const url = readText(input.url);
    if (!SHOP_CATEGORY_URL.test(url)) throw new Error("tiktok_shop_category 必须传 TikTok Shop 分类页链接，例如 https://shop.tiktok.com/us/c/skincare/848776。");
    return { url };
  }
  const query = readText(input.query).replace(scene === "tiktok_hashtag" ? /^#/ : scene === "tiktok_creator_profile" ? /^@/ : /^$/, "");
  if (!query || query.length > 200) throw new Error(`${scene} 必须传 query，最多 200 个字符。`);
  if (scene === "tiktok_creator_profile" && !/^[\w.]{2,30}$/.test(query)) throw new Error("query 必须是达人的用户名，例如 zachking。");
  return { query };
}

function toDiscoveryRequest(args) {
  const input = args && typeof args === "object" ? args : {};
  const scene = readChoice(input.scene, "scene", SCENE_NAMES, "");
  const { fallback, max } = SCENES[scene];
  const targetCount = scene === "tiktok_creator_profile" ? 1 : input.targetCount ?? fallback;
  if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > max) throw new Error(`${scene} 的 targetCount 必须是 1-${max} 的整数。`);
  const saveDir = readText(input.save_dir);
  return { action: scene, params: { ...readTarget(scene, input), targetCount, ...(saveDir ? { save_dir: saveDir } : {}) } };
}

const getDiscoveryHomeUrl = (action) => (Object.hasOwn(SCENES, action) ? SCENES[action].home : "");

module.exports = { DISCOVERY_TOOLS, isDiscoveryTool, toDiscoveryRequest, getDiscoveryHomeUrl };
