// 各国零售平台（扩展侧共用一套按配置读取页面的采集器）。
// reviews：可采集评价；searchOnly：商品页无法稳定打开，只支持搜索。
// 需要与扩展 src/utils/retail/routes.ts 保持一致。

const RETAIL_PLATFORMS = {
  rakuten: { label: "日本乐天", region: "日本", home: "https://www.rakuten.co.jp/", reviews: true },
  mercari: { label: "Mercari", region: "日本", home: "https://jp.mercari.com/" },
  ssg: { label: "SSG", region: "韩国", home: "https://www.ssg.com/", reviews: true },
  lotteon: { label: "Lotte ON", region: "韩国", home: "https://www.lotteon.com/" },
  tokopedia: { label: "Tokopedia", region: "印尼", home: "https://www.tokopedia.com/", reviews: true },
  tiki: { label: "Tiki", region: "越南", home: "https://tiki.vn/" },
  flipkart: { label: "Flipkart", region: "印度", home: "https://www.flipkart.com/", searchOnly: true },
  falabella: {
    label: "Falabella", region: "智利、秘鲁、哥伦比亚", home: "https://www.falabella.com/falabella-cl",
    countries: ["CL", "PE", "CO"], reviews: true
  },
  americanas: { label: "Americanas", region: "巴西", home: "https://www.americanas.com.br/", reviews: true },
  magalu: { label: "Magalu", region: "巴西", home: "https://www.magazineluiza.com.br/" },
  coppel: { label: "Coppel", region: "墨西哥", home: "https://www.coppel.com/" },
  liverpool: { label: "Liverpool", region: "墨西哥", home: "https://www.liverpool.com.mx/" },
  otto: { label: "OTTO", region: "德国", home: "https://www.otto.de/", reviews: true },
  zalando: { label: "Zalando", region: "德国", home: "https://en.zalando.de/" },
  galaxus: { label: "Galaxus", region: "德国", home: "https://www.galaxus.de/" },
  argos: { label: "Argos", region: "英国", home: "https://www.argos.co.uk/", reviews: true },
  fnac: { label: "Fnac", region: "法国", home: "https://www.fnac.com/", reviews: true },
  elcorteingles: { label: "El Corte Inglés", region: "西班牙", home: "https://www.elcorteingles.es/" },
  hepsiburada: { label: "Hepsiburada", region: "土耳其", home: "https://www.hepsiburada.com/", reviews: true },
  jbhifi: { label: "JB Hi-Fi", region: "澳大利亚", home: "https://www.jbhifi.com.au/" },
  myer: { label: "Myer", region: "澳大利亚", home: "https://www.myer.com.au/" }
};

const RETAIL_NAMES = Object.keys(RETAIL_PLATFORMS);
const REVIEW_NAMES = RETAIL_NAMES.filter((name) => RETAIL_PLATFORMS[name].reviews);
const SEARCH_ONLY_NAMES = RETAIL_NAMES.filter((name) => RETAIL_PLATFORMS[name].searchOnly);

/** 平台参数说明：按地区列出，方便按目标市场选择。 */
const RETAIL_GUIDE = RETAIL_NAMES.map((name) => `${name}（${RETAIL_PLATFORMS[name].region}）`).join("、");

function assertRetailKind(platform, kind) {
  const entry = Object.prototype.hasOwnProperty.call(RETAIL_PLATFORMS, platform) ? RETAIL_PLATFORMS[platform] : null;
  if (!entry || kind === "search") return;
  if (kind === "product" && entry.searchOnly) throw new Error(`${entry.label}目前只支持搜索，不支持商品详情。`);
  if (kind === "reviews" && !entry.reviews) {
    throw new Error(`${entry.label}暂不支持采集评价。各国零售平台中支持评价的有：${REVIEW_NAMES.join("、")}。`);
  }
}

module.exports = { RETAIL_PLATFORMS, RETAIL_NAMES, REVIEW_NAMES, SEARCH_ONLY_NAMES, RETAIL_GUIDE, assertRetailKind };
