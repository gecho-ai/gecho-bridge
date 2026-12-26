const assert = require("node:assert/strict");
const { test } = require("node:test");
const { COMMUNITY_TOOLS, isCommunityTool, toCommunityRequest, getCommunityHomeUrl } = require("../community-tools");

const POST_URL = "https://www.reddit.com/r/Cooking/comments/1abc23/which_blender/";
const PIN_URL = "https://www.pinterest.com/pin/338825571980986861/";
const reddit = (args) => toCommunityRequest({ platform: "reddit", ...args });
const VIDEO_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const youtube = (args) => toCommunityRequest({ platform: "youtube", ...args });
const pinterest = (args) => toCommunityRequest({ platform: "pinterest", ...args });

test("community platforms are a parameter of one tool", () => {
  assert.deepEqual(COMMUNITY_TOOLS.map((tool) => tool.name), ["community_collect"]);
  assert.deepEqual(COMMUNITY_TOOLS[0].inputSchema.properties.platform.enum, ["reddit", "pinterest", "youtube", "trustpilot", "instagram", "threads", "tumblr"]);
  assert.ok(isCommunityTool("community_collect"));
  assert.equal(isCommunityTool("reddit_search"), false);
});

test("Reddit arguments select the extension action", () => {
  assert.deepEqual(reddit({ query: " portable blender ", subreddit: "r/BuyItForLife", sort: "top", time_range: "year", targetCount: 5 }), {
    action: "reddit_search",
    params: { query: "portable blender", subreddit: "BuyItForLife", sort: "top", time_range: "year", targetCount: 5 }
  });
  assert.deepEqual(reddit({ query: "blender" }), { action: "reddit_search", params: { query: "blender", targetCount: 25 } });
  assert.deepEqual(reddit({ url: POST_URL, save_dir: "/tmp/x" }), {
    action: "reddit_post_detail",
    params: { url: POST_URL, targetCount: 50, save_dir: "/tmp/x" }
  });
  for (const url of ["https://redd.it/1abc23", "https://old.reddit.com/comments/1abc23"]) {
    assert.equal(reddit({ url, targetCount: 500 }).params.url, url);
  }
});

test("Pinterest arguments select the extension action", () => {
  assert.deepEqual(pinterest({ query: "kitchen decor", targetCount: 10 }), {
    action: "pinterest_search", params: { query: "kitchen decor", targetCount: 10 }
  });
  assert.deepEqual(pinterest({ url: PIN_URL }), { action: "pinterest_pin", params: { url: PIN_URL, targetCount: 1 } });
  assert.ok(pinterest({ url: "https://in.pinterest.com/pin/some-title--338825571980986861/" }));
});

test("YouTube arguments select the extension action", () => {
  assert.deepEqual(youtube({ query: "blender review" }), { action: "youtube_video_search", params: { query: "blender review", targetCount: 25 } });
  assert.deepEqual(youtube({ url: VIDEO_URL }), { action: "youtube_video_detail", params: { url: VIDEO_URL, targetCount: 50 } });
  for (const url of ["https://youtu.be/dQw4w9WgXcQ?si=x", "https://m.youtube.com/watch?app=desktop&v=dQw4w9WgXcQ&t=5s", "https://www.youtube.com/live/dQw4w9WgXcQ"]) assert.ok(youtube({ url }));
  for (const url of ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=short", "https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ", "http://youtu.be/dQw4w9WgXcQ", PIN_URL]) {
    assert.throws(() => youtube({ url }), /Shorts/);
  }
  assert.throws(() => youtube({ query: "a", sort: "top" }), /sort/);
  assert.throws(() => youtube({ query: "a".repeat(201) }), /query/);
  assert.throws(() => youtube({ url: VIDEO_URL, targetCount: 1001 }), /targetCount/);
});

test("search-only platforms reject links", () => {
  for (const platform of ["threads", "tumblr"]) {
    assert.deepEqual(toCommunityRequest({ platform, query: "blender" }), { action: `${platform}_search`, params: { query: "blender", targetCount: 25 } });
    assert.throws(() => toCommunityRequest({ platform, url: `https://www.${platform}.com/a` }), /query/);
    assert.throws(() => toCommunityRequest({ platform, query: "a", targetCount: 501 }), /targetCount/);
    assert.match(getCommunityHomeUrl(`${platform}_search`), /^https:/);
  }
});

test("Instagram opens posts one by one, so it reads fewer", () => {
  assert.deepEqual(toCommunityRequest({ platform: "instagram", query: "blender" }), { action: "instagram_search", params: { query: "blender", targetCount: 12 } });
  assert.throws(() => toCommunityRequest({ platform: "instagram", query: "a", targetCount: 101 }), /targetCount/);
  assert.throws(() => toCommunityRequest({ platform: "instagram", url: "https://www.instagram.com/p/a/" }), /query/);
  assert.match(getCommunityHomeUrl("instagram_search"), /^https:/);
});

test("Trustpilot arguments select the extension action", () => {
  const trustpilot = (args) => toCommunityRequest({ platform: "trustpilot", ...args });
  const url = "https://www.trustpilot.com/review/blendjet.com";
  assert.deepEqual(trustpilot({ query: "blender" }), { action: "trustpilot_search", params: { query: "blender", targetCount: 25 } });
  assert.deepEqual(trustpilot({ url }), { action: "trustpilot_company", params: { url, targetCount: 50 } });
  assert.ok(trustpilot({ url: "https://uk.trustpilot.com/review/www.blender.org?page=2" }));
  for (const bad of ["https://blendjet.com", "https://www.trustpilot.com/reviews/6b278def7e8e843da0411ab3", "https://trustpilot.com.evil.test/review/a.com"]) {
    assert.throws(() => trustpilot({ url: bad }), /trustpilot/);
  }
  assert.throws(() => trustpilot({ url, targetCount: 1001 }), /targetCount/);
  assert.throws(() => trustpilot({ query: "a", targetCount: 501 }), /targetCount/);
});

test("invalid arguments are rejected before a browser is opened", () => {
  assert.throws(() => toCommunityRequest(undefined), /platform/);
  assert.throws(() => toCommunityRequest({ platform: "quora", query: "a" }), /platform/);
  assert.throws(() => toCommunityRequest({ platform: "toString", query: "a" }), /platform/);
  for (const args of [{}, { query: " " }, { query: "a", url: POST_URL }]) assert.throws(() => reddit(args), /query 和 url/);
  for (const url of ["https://www.reddit.com/r/Cooking/s/AbCd", "https://www.reddit.com/r/Cooking/", "https://reddit.com.evil.test/comments/1abc23", "http://www.reddit.com/comments/1abc23", PIN_URL]) {
    assert.throws(() => reddit({ url }), /url/);
  }
  for (const url of ["https://pin.it/abc", "https://www.pinterest.com/pin/AWz6NW/", "https://pinterest.com.evil.test/pin/338825571980986861/", POST_URL]) {
    assert.throws(() => pinterest({ url }), /url/);
  }
  assert.throws(() => reddit({ url: POST_URL, subreddit: "Cooking" }), /subreddit/);
  assert.throws(() => pinterest({ query: "a", sort: "top" }), /sort/);
  assert.throws(() => reddit({ query: "a", subreddit: "../x" }), /subreddit/);
  assert.throws(() => reddit({ query: "a".repeat(301) }), /query/);
  assert.throws(() => pinterest({ query: "a".repeat(201) }), /query/);
  assert.throws(() => reddit({ query: "a", sort: "best" }), /sort/);
  assert.throws(() => reddit({ query: "a", time_range: "decade" }), /time_range/);
  for (const targetCount of [0, 1001, 1.5, "5"]) assert.throws(() => reddit({ query: "a", targetCount }), /targetCount/);
  assert.throws(() => reddit({ url: POST_URL, targetCount: 1001 }), /targetCount/);
  assert.throws(() => pinterest({ url: PIN_URL, targetCount: 2 }), /targetCount/);
});

test("browser launch targets the requested community", () => {
  for (const action of ["reddit_search", "reddit_post_detail"]) assert.equal(getCommunityHomeUrl(action), "https://www.reddit.com/");
  for (const action of ["pinterest_search", "pinterest_pin"]) assert.equal(getCommunityHomeUrl(action), "https://www.pinterest.com/");
  for (const action of ["youtube_video_search", "youtube_video_detail"]) assert.equal(getCommunityHomeUrl(action), "https://www.youtube.com/");
  for (const action of ["trustpilot_search", "trustpilot_company"]) assert.equal(getCommunityHomeUrl(action), "https://www.trustpilot.com/");
  for (const action of ["x_search", "toString", "", undefined]) assert.equal(getCommunityHomeUrl(action), "");
});
