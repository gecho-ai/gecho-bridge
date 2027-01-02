"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { after, before, beforeEach, test } = require("node:test");
const { saveResultHistory } = require("../result-history");
const { describeBatch } = require("../batch-collect");
const { describeEntity, toEntity, valueOf } = require("../src/results/entities");
const { resultIdOf } = require("../src/results/store");
const { callTool } = require("../src/mcp/call-tool");

let bridge;
let dataDir;
let searchResponse;

before(async () => {
  bridge = http.createServer((req, res) => {
    req.resume();
    const body = req.url === "/ping" ? { status: "ok", extensionConnected: false, packageVersion: "1.0.0", dataDir } : searchResponse;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => bridge.listen(0, "127.0.0.1", resolve));
  process.env.GECHO_BRIDGE_URL = `http://127.0.0.1:${bridge.address().port}`;
});
after(() => { bridge.close(); delete process.env.GECHO_BRIDGE_URL; });
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-results-")); });

const product = (asin, price, extra = {}) => ({ asin, title: `Cup ${asin}`, price, productUrl: `https://www.amazon.com/dp/${asin}`, ...extra });
const DAY = 86400000;

function save(data, { query = "cup", now = Date.now(), params = {}, meta } = {}) {
  return saveResultHistory({ dataDir, fileName: `amazon_search_${query}_results.json`, action: "amazon_search", params: { query, targetCount: 20, ...params }, data, meta, now });
}

const textOf = (result) => result.content.map(({ text }) => text).join("\n");

test("items from every platform become the same few fields; missing counts stay empty", () => {
  const video = toEntity({ id: 1, title: "V", author: "a", playCount: 9, likeCount: 0, commentCount: 0, countEvidence: { commentCount: { status: "missing" } }, videoUrl: "https://t.co/v" }, 0, "tiktok_search");
  assert.deepEqual([video.kind, video.metrics.plays, video.metrics.likes, video.metrics.comments, video.metrics.shares], ["content", 9, 0, null, null]);
  const untitled = toEntity({ id: 2, title: "", author: "a", authorName: "A", playCount: 9, authorFollowerCount: 5, videoUrl: "https://t.co/v" }, 0, "tiktok_search");
  assert.deepEqual([untitled.kind, untitled.title, untitled.metrics.plays], ["content", "", 9], "a video without a caption is not an account");
  assert.equal(toEntity({ nickname: "N", followerCount: 5, likeCount: 3 }, 0, "tiktok_influencer").kind, "account");
  assert.equal(toEntity({ text: "post", url: "https://x.com/a/status/1", videoUrl: "https://video.twimg.com/a.mp4" }, 0, "x_search").url, "https://x.com/a/status/1");
  assert.equal(toEntity({ product_id: 5, product_name: "P", cover_image_url: "https://i/p.jpg" }, 0, "tiktok_shop_search").kind, "product");
  assert.equal(toEntity({ author: "a", rating: 5, body: "Nice" }, 0, "amazon_reviews").kind, "comment");
  assert.equal(toEntity({ title: "x", url: "javascript:alert(1)" }, 0, "x_search").url, "");
  assert.equal(toEntity({ text: "Twist &amp; Go &amp;lt;" }, 0, "x_search").title, "Twist & Go &lt;", "decoded once");
  assert.equal(toEntity({ nothing: 1 }, 0, "x_search"), null);
  assert.equal(toEntity({ product_name_cn: "簇", title: "t" }, 0, "tiktok_insight"), null);
  assert.match(describeEntity(video), /播放 9 赞 0/);
  assert.doesNotMatch(describeEntity(video), /评论/);
});

test("prices are read in the formats used by different sites", () => {
  for (const [text, value] of [["$1,299.00", 1299], ["1.299,00 €", 1299], ["39,99", 39.99], ["₽ 1 299", 1299], ["¥12.5-20", 12.5], ["Rp125.000", 125000], [8, 8], ["", null], ["免费", null]]) {
    assert.equal(valueOf({ price: text }, "price"), value, String(text));
  }
});

test("a list result is described line by line and its number reads everything else", async () => {
  const data = Array.from({ length: 30 }, (_, index) => product(`A${index}`, `$${index + 1}.00`, { secretField: `raw-${index}` }));
  const historyPath = await save(data);
  searchResponse = { success: true, data, savePath: "/tmp/a.json", historyPath };
  const collected = await callTool("amazon_search", { query: "cup" });
  const resultId = resultIdOf(historyPath);
  assert.match(textOf(collected), new RegExp(resultId));
  assert.match(textOf(collected), /1\. Cup A0｜\$1\.00/);
  assert.match(textOf(collected), /还有 10 条/);
  assert.doesNotMatch(textOf(collected), /raw-0/);
  assert.equal(collected.structuredContent.items.length, 20);
  assert.equal(collected.structuredContent.resultId, resultId);

  const rest = await callTool("get_result", { resultId, offset: 20 });
  assert.match(textOf(rest), /21\. Cup A20/);
  assert.match(textOf(rest), /secretField/, "available raw fields are listed");
  const sorted = await callTool("get_result", { resultId, sortBy: "price", minValue: 5, limit: 2, fields: ["asin", "secretField"] });
  assert.match(textOf(sorted), /符合条件 26 条/);
  assert.match(textOf(sorted), /"#":30,"asin":"A29","secretField":"raw-29"/);
  assert.deepEqual(sorted.structuredContent.items.map(({ index }) => index), [29, 28]);
  assert.match(textOf(await callTool("get_result", { resultId, contains: "cup a29" })), /符合条件 1 条/);
});

test("nothing is dropped when a result cannot be read again or carries comments", async () => {
  const data = [product("A1", "$1", { secretField: "raw" })];
  searchResponse = { success: true, data };
  const unsaved = await callTool("amazon_search", { query: "cup" });
  assert.match(textOf(unsaved), /"secretField": "raw"/);
  assert.equal(unsaved.structuredContent.resultId, "");

  searchResponse = { success: true, historyPath: await save(data), data: [{ title: "V", videoUrl: "https://a/b", comment_list: ["great"] }] };
  assert.match(textOf(await callTool("facebook_reels_search", { query: "cup" })), /"great"/);
});

test("recent results can be found, and only by number", async () => {
  await save([product("A1", "$1")], { query: "cup", now: Date.now() - DAY });
  const latest = await save([product("B1", "$1"), product("B2", "$2")], { query: "lamp", meta: { status: "partial" } });
  fs.writeFileSync(path.join(path.dirname(latest), "99999999-broken.json"), "{");
  const { structuredContent } = await callTool("list_results", {});
  assert.deepEqual(structuredContent.results.map(({ target, count, status }) => [target, count, status]), [["lamp", 2, "partial"], ["cup", 1, "ok"]]);
  assert.equal((await callTool("list_results", { query: "CUP" })).structuredContent.results.length, 1);
  assert.equal((await callTool("list_results", { platform: "tiktok" })).structuredContent.results.length, 0);
  for (const resultId of ["../../etc/passwd", latest, "r000000000000", undefined]) {
    assert.equal((await callTool("get_result", { resultId })).isError, true, String(resultId));
  }
});

test("comparison uses the previous collection with the same conditions", async () => {
  await save([product("Z", "$1")], { now: Date.now() - DAY, params: { marketplace: "de" } });
  const first = await save([product("A", "$10.00", { soldCount: 5 }), product("B", "$3")], { now: Date.now() - 2 * DAY });
  const second = await save([product("A", "$8.00", { soldCount: null }), product("C", "$4")], { params: { targetCount: 50 } });
  const result = await callTool("compare_results", { resultId: resultIdOf(second) });
  const data = result.structuredContent;
  assert.equal(data.baseResultId, resultIdOf(first));
  assert.deepEqual(data.changed.map(({ entity, changes }) => [entity.id, changes]), [["A", [{ name: "price", before: 10, after: 8 }]]], "a count that was not collected is not a change");
  assert.deepEqual([data.added[0].id, data.removed[0].id], ["C", "B"]);
  assert.match(textOf(result), /价格 10 → 8/);
  assert.match(textOf(result), /不一定已下架/);
  assert.equal((await callTool("compare_results", { resultId: resultIdOf(first) })).structuredContent.available, false);
});

test("the agent reads exactly what the user picked on the page", async () => {
  const resultId = resultIdOf(await save([product("A", "$1"), product("B", "$2"), product("C", "$3")]));
  assert.equal((await callTool("get_result", { selectionId: "latest" })).isError, true);
  assert.equal((await callTool("save_selection", { resultId, indexes: [3] })).isError, true);
  const { selectionId } = (await callTool("save_selection", { resultId, indexes: [2, 0, 2] })).structuredContent;
  for (const id of [selectionId, "latest"]) {
    const picked = await callTool("get_result", { selectionId: id });
    assert.deepEqual(picked.structuredContent.items.map((item) => item.id), ["A", "C"]);
    assert.match(textOf(picked), /用户勾选了 2 条/);
  }
  const opened = await callTool("open_gecho", { resultId });
  assert.equal(opened.structuredContent.kind, "status");
  assert.equal(opened.structuredContent.collection.items.length, 3);
});

test("each batch target lists its own result number", () => {
  const historyPath = "/data/history/amazon_product_A/20261231-000000-000.json";
  assert.match(describeBatch([{ target: "A", status: "ok", count: 1, historyPath }]), new RegExp(`A：ok，1 条，结果编号 ${resultIdOf(historyPath)}`));
});
