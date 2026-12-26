const assert = require("node:assert/strict");
const { test } = require("node:test");
const { WEBSITE_TOOLS, isWebsiteTool, toWebsiteRequest, getWebsiteHomeUrl } = require("../website-tools");

test("a domain or address selects the website action", () => {
  assert.deepEqual(WEBSITE_TOOLS.map((tool) => tool.name), ["website_insight"]);
  assert.ok(isWebsiteTool("website_insight"));
  for (const domain of ["gymshark.com", " https://www.Gymshark.com/products?x=1 "]) {
    assert.deepEqual(toWebsiteRequest({ domain }), { action: "semrush_website", params: { domain: "gymshark.com", query: "gymshark.com", targetCount: 1 } });
  }
  assert.equal(toWebsiteRequest({ domain: "a.co.uk", save_dir: "/tmp/x" }).params.save_dir, "/tmp/x");
  for (const domain of [undefined, "", "gymshark", "a b.com", "localhost"]) assert.throws(() => toWebsiteRequest({ domain }), /domain/);
  assert.equal(toWebsiteRequest({ domain: "a.com", source: "ahrefs" }).action, "ahrefs_website");
  assert.throws(() => toWebsiteRequest({ domain: "a.com", source: "similarweb" }), /source/);
  assert.match(getWebsiteHomeUrl("ahrefs_website"), /^https:/);
  assert.match(getWebsiteHomeUrl("semrush_website"), /^https:/);
  assert.equal(getWebsiteHomeUrl("reddit_search"), "");
});
