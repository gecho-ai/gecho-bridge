const assert = require("node:assert/strict");
const { test } = require("node:test");
const { DISCOVERY_TOOLS, isDiscoveryTool, toDiscoveryRequest, getDiscoveryHomeUrl } = require("../discovery-tools");

test("one tool covers every discovery scene", () => {
  assert.deepEqual(DISCOVERY_TOOLS.map((tool) => tool.name), ["market_discovery"]);
  assert.ok(isDiscoveryTool("market_discovery"));
  assert.equal(isDiscoveryTool("tiktok_search"), false);
  for (const scene of DISCOVERY_TOOLS[0].inputSchema.properties.scene.enum) assert.match(getDiscoveryHomeUrl(scene), /^https:/);
  assert.equal(getDiscoveryHomeUrl("amazon_search"), "");
  assert.throws(() => toDiscoveryRequest({ scene: "x" }), /scene/);
});

test("TikTok scenes map to extension actions", () => {
  assert.deepEqual(toDiscoveryRequest({ scene: "tiktok_hashtag", query: "#blender" }), { action: "tiktok_hashtag", params: { query: "blender", targetCount: 30 } });
  assert.deepEqual(toDiscoveryRequest({ scene: "tiktok_creator_search", query: "portable blender", targetCount: 5, save_dir: "/tmp/x" }), {
    action: "tiktok_creator_search", params: { query: "portable blender", targetCount: 5, save_dir: "/tmp/x" }
  });
  assert.deepEqual(toDiscoveryRequest({ scene: "tiktok_creator_profile", query: "@blendjet", targetCount: 9 }).params, { query: "blendjet", targetCount: 1 });
  const url = "https://shop.tiktok.com/us/c/skincare/848776";
  assert.deepEqual(toDiscoveryRequest({ scene: "tiktok_shop_category", url }).params, { url, targetCount: 30 });
  assert.throws(() => toDiscoveryRequest({ scene: "tiktok_shop_category", url: "https://shop.tiktok.com/us/s?q=a" }), /分类页/);
  assert.throws(() => toDiscoveryRequest({ scene: "tiktok_hashtag" }), /query/);
  assert.throws(() => toDiscoveryRequest({ scene: "tiktok_creator_search", query: "a", targetCount: 501 }), /targetCount/);
});

test("music, account and channel scenes accept ids, names and links", () => {
  const query = (scene, value) => toDiscoveryRequest({ scene, query: value }).params.query;
  assert.equal(query("tiktok_music", "6689804660171082501"), "6689804660171082501");
  assert.equal(query("tiktok_music", "https://www.tiktok.com/music/sound-6689804660171082501"), "https://www.tiktok.com/music/sound-6689804660171082501");
  assert.throws(() => query("tiktok_music", "summer"), /音乐编号/);
  assert.deepEqual(toDiscoveryRequest({ scene: "x_account", query: "@nutribullet" }), { action: "x_account", params: { query: "nutribullet", targetCount: 30 } });
  assert.throws(() => query("x_account", "two words"), /X 用户名/);
  for (const value of ["@NutriBullet", "UCaaaaaaaaaaaaaaaaaaaaaa", "https://www.youtube.com/@NutriBullet/videos", "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa"]) assert.equal(query("youtube_channel", value), value);
  for (const bad of ["my channel", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]) assert.throws(() => query("youtube_channel", bad), /YouTube/);
});

test("Amazon rankings check category, list and site", () => {
  assert.deepEqual(toDiscoveryRequest({ scene: "amazon_ranking", category: "Kitchen/289913", marketplace: "uk", page: 2 }), {
    action: "amazon_ranking",
    params: { category: "kitchen/289913", ranking: "bestsellers", marketplace: "UK", page: 2, query: "UK bestsellers kitchen/289913 p2", targetCount: 50 }
  });
  for (const bad of [{}, { category: "a b" }, { category: "kitchen", ranking: "x" }, { category: "kitchen", marketplace: "FR" }, { category: "kitchen", page: 3 }]) {
    assert.throws(() => toDiscoveryRequest({ scene: "amazon_ranking", ...bad }));
  }
});
