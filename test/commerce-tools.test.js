const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { COMMERCE_TOOLS, isCommerceTool, toCommerceRequest, getCommerceHomeUrl } = require("../commerce-tools");
const { RETAIL_NAMES, REVIEW_NAMES } = require("../retail-platforms");
const { COMMUNITY_TOOLS } = require("../community-tools");

const { listTools } = require("../src/tools/definitions");

test("commerce platforms are a parameter of three tools", () => {
  assert.deepEqual(COMMERCE_TOOLS.map((tool) => tool.name), ["ecommerce_search", "ecommerce_product", "ecommerce_reviews"]);
  for (const { name, inputSchema } of COMMERCE_TOOLS) {
    assert.ok(isCommerceTool(name));
    assert.deepEqual(inputSchema.properties.platform.enum, ["taobao", "1688", "ozon", "shopee", "mercadolibre", "etsy", "walmart", "lazada", ...RETAIL_NAMES]);
    assert.ok(inputSchema.required.includes("platform"));
  }
  assert.equal(isCommerceTool("amazon_search"), false);
  assert.equal(isCommerceTool("toString"), false);
});

// 已发布的 Skill 和用户配置依赖这些名字，不能改名或删除。
const PUBLISHED_TOOLS = [
  "tiktok_search", "tiktok_insight", "check_insight_status", "tiktok_influencer", "tiktok_shop_search", "tiktok_product", "tiktok_video",
  "x_search", "x_post_detail", "youtube_shorts_search", "facebook_reels_search", "amazon_search", "amazon_product", "amazon_reviews",
  "ecommerce_search", "ecommerce_product", "ecommerce_reviews", "community_collect", "website_insight", "market_discovery", "batch_collect"
];

test("published tool names stay, with only the workbench, result and monitor tools added", () => {
  const names = listTools().map(({ name }) => name);
  assert.deepEqual([...names].sort(), [...PUBLISHED_TOOLS, "open_gecho", "gecho_login", "gecho_auth_status", "get_result", "list_results", "compare_results", "save_selection", "create_monitor", "list_monitors", "update_monitor"].sort());
  assert.equal(listTools({ pages: false }).some(({ name }) => ["gecho_auth_status", "save_selection"].includes(name)), false);
});

test("every tool has a title and honest behaviour hints", () => {
  for (const { name, title, annotations } of listTools()) {
    assert.ok(title, name);
    const readOnly = ["open_gecho", "gecho_login", "gecho_auth_status", "check_insight_status", "get_result", "list_results", "compare_results", "list_monitors"].includes(name);
    assert.equal(annotations.readOnlyHint, readOnly, name);
    assert.equal(annotations.destructiveHint, name === "update_monitor", "only deleting a monitor cannot be undone");
  }
});

test("tool calls map to extension actions", () => {
  assert.deepEqual(toCommerceRequest("ecommerce_search", { platform: "shopee", query: " tumbler ", country: "my", targetCount: 5 }), {
    action: "shopee_search",
    params: { query: "tumbler", country: "MY", targetCount: 5 }
  });
  assert.deepEqual(toCommerceRequest("ecommerce_search", { platform: "1688", query: "榨汁杯" }), {
    action: "1688_search",
    params: { query: "榨汁杯", targetCount: 20 }
  });
  assert.deepEqual(toCommerceRequest("ecommerce_product", { platform: "taobao", product_url: "123456", targetCount: 9 }), {
    action: "taobao_product",
    params: { product_url: "123456" }
  });
  assert.deepEqual(toCommerceRequest("ecommerce_reviews", { platform: "ozon", product_url: "https://www.ozon.ru/product/1/", save_dir: "/tmp/x" }), {
    action: "ozon_reviews",
    params: { product_url: "https://www.ozon.ru/product/1/", targetCount: 20, save_dir: "/tmp/x" }
  });
});

test("Etsy uses the shared commerce tools", () => {
  const product_url = "https://www.etsy.com/listing/4563489481";
  assert.deepEqual(toCommerceRequest("ecommerce_search", { platform: "etsy", query: "personalized gift" }), {
    action: "etsy_search", params: { query: "personalized gift", targetCount: 20 }
  });
  assert.equal(toCommerceRequest("ecommerce_reviews", { platform: "etsy", product_url }).action, "etsy_reviews");
  assert.throws(() => toCommerceRequest("ecommerce_search", { platform: "etsy", query: "mug", country: "US" }), /country/);
  assert.equal(getCommerceHomeUrl("etsy_product"), "https://www.etsy.com/");
});

test("Walmart uses the shared commerce tools", () => {
  const product_url = "https://www.walmart.com/ip/5113183757";
  assert.deepEqual(toCommerceRequest("ecommerce_search", { platform: "walmart", query: "portable blender", targetCount: 60 }), {
    action: "walmart_search", params: { query: "portable blender", targetCount: 60 }
  });
  assert.equal(toCommerceRequest("ecommerce_reviews", { platform: "walmart", product_url }).action, "walmart_reviews");
  assert.throws(() => toCommerceRequest("ecommerce_search", { platform: "walmart", query: "mug", country: "US" }), /country/);
  assert.equal(getCommerceHomeUrl("walmart_search"), "https://www.walmart.com/");
});

test("Lazada accepts its own countries only", () => {
  assert.deepEqual(toCommerceRequest("ecommerce_search", { platform: "lazada", query: "blender", country: "th" }), {
    action: "lazada_search", params: { query: "blender", country: "TH", targetCount: 20 }
  });
  assert.throws(() => toCommerceRequest("ecommerce_search", { platform: "lazada", query: "blender", country: "TW" }), /country/);
  assert.equal(getCommerceHomeUrl("lazada_product"), "https://www.lazada.sg/");
});

test("invalid arguments are rejected before a browser is opened", () => {
  const search = (args) => () => toCommerceRequest("ecommerce_search", { platform: "shopee", query: "cup", ...args });
  assert.throws(search({ platform: "amazon" }), /platform/);
  assert.throws(search({ platform: undefined }), /platform/);
  assert.throws(search({ query: "  " }), /query/);
  assert.throws(search({ query: "a".repeat(201) }), /query/);
  assert.throws(search({ country: "MX" }), /country/);
  assert.throws(search({ platform: "taobao", country: "CN" }), /country/);
  for (const targetCount of [0, 1001, 1.5, "5"]) assert.throws(search({ targetCount }), /targetCount/);
  assert.throws(() => toCommerceRequest("ecommerce_product", { platform: "ozon" }), /product_url/);
  assert.throws(() => toCommerceRequest("ecommerce_search", undefined), /platform/);
});

test("browser launch targets the requested platform", () => {
  assert.equal(getCommerceHomeUrl("1688_search"), "https://www.1688.com/");
  assert.equal(getCommerceHomeUrl("mercadolibre_reviews"), "https://www.mercadolibre.com.mx/");
  for (const action of ["amazon_search", "tiktok_product", "x_search", "", undefined]) assert.equal(getCommerceHomeUrl(action), "");
});

test("retail platforms map to extension actions and reject what they cannot do", () => {
  assert.equal(RETAIL_NAMES.length, 21);
  for (const platform of RETAIL_NAMES) {
    assert.equal(toCommerceRequest("ecommerce_search", { platform, query: "blender" }).action, `${platform}_search`);
    assert.match(getCommerceHomeUrl(`${platform}_search`), /^https:\/\//);
    const reviews = () => toCommerceRequest("ecommerce_reviews", { platform, product_url: "https://example.com/p" });
    if (REVIEW_NAMES.includes(platform)) assert.equal(reviews().action, `${platform}_reviews`);
    else assert.throws(reviews, /暂不支持采集评价/);
  }
  assert.throws(() => toCommerceRequest("ecommerce_product", { platform: "flipkart", product_url: "https://www.flipkart.com/x" }), /只支持搜索/);
  assert.equal(toCommerceRequest("ecommerce_search", { platform: "falabella", query: "licuadora", country: "pe" }).params.country, "PE");
  assert.throws(() => toCommerceRequest("ecommerce_search", { platform: "falabella", query: "licuadora", country: "MX" }), /country/);
  assert.throws(() => toCommerceRequest("ecommerce_search", { platform: "otto", query: "mixer", country: "DE" }), /country/);
});
