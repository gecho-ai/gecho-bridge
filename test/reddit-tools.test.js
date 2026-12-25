const assert = require("node:assert/strict");
const { test } = require("node:test");
const { REDDIT_TOOLS, isRedditTool, toRedditRequest, getRedditHomeUrl } = require("../reddit-tools");

const POST_URL = "https://www.reddit.com/r/Cooking/comments/1abc23/which_blender/";

test("Reddit search and post detail share one tool", () => {
  assert.deepEqual(REDDIT_TOOLS.map((tool) => tool.name), ["reddit_collect"]);
  assert.ok(isRedditTool("reddit_collect"));
  assert.equal(isRedditTool("reddit_search"), false);
});

test("arguments select the extension action", () => {
  assert.deepEqual(toRedditRequest({ query: " portable blender ", subreddit: "r/BuyItForLife", sort: "top", time_range: "year", targetCount: 5 }), {
    action: "reddit_search",
    params: { query: "portable blender", subreddit: "BuyItForLife", sort: "top", time_range: "year", targetCount: 5 }
  });
  assert.deepEqual(toRedditRequest({ query: "blender" }), { action: "reddit_search", params: { query: "blender", targetCount: 25 } });
  assert.deepEqual(toRedditRequest({ url: POST_URL, save_dir: "/tmp/x" }), {
    action: "reddit_post_detail",
    params: { url: POST_URL, targetCount: 50, save_dir: "/tmp/x" }
  });
  for (const url of ["https://redd.it/1abc23", "https://old.reddit.com/comments/1abc23"]) {
    assert.equal(toRedditRequest({ url, targetCount: 500 }).params.url, url);
  }
});

test("invalid arguments are rejected before a browser is opened", () => {
  const reject = (args, pattern) => assert.throws(() => toRedditRequest(args), pattern);
  for (const args of [undefined, {}, { query: " " }, { query: "a", url: POST_URL }]) reject(args, /query 和 url/);
  for (const url of ["https://www.reddit.com/r/Cooking/s/AbCd", "https://www.reddit.com/r/Cooking/", "https://reddit.com.evil.test/comments/1abc23", "http://www.reddit.com/comments/1abc23"]) reject({ url }, /url/);
  reject({ url: POST_URL, subreddit: "Cooking" }, /subreddit/);
  reject({ query: "a", subreddit: "../x" }, /subreddit/);
  reject({ query: "a".repeat(301) }, /query/);
  reject({ query: "a", sort: "best" }, /sort/);
  reject({ query: "a", time_range: "decade" }, /time_range/);
  for (const targetCount of [0, 201, 1.5, "5"]) reject({ query: "a", targetCount }, /targetCount/);
  reject({ url: POST_URL, targetCount: 501 }, /targetCount/);
});

test("browser launch targets Reddit", () => {
  for (const action of ["reddit_search", "reddit_post_detail"]) assert.equal(getRedditHomeUrl(action), "https://www.reddit.com/");
  for (const action of ["x_search", "toString", "", undefined]) assert.equal(getRedditHomeUrl(action), "");
});
