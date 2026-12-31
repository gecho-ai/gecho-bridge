const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const projectRoot = path.resolve(__dirname, "..");
const { listTools } = require("../src/tools/definitions");
const serverSource = fs.readFileSync(path.join(projectRoot, "server.js"), "utf8");
const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));

test("YouTube Shorts and Facebook Reels are public Bridge tools", () => {
  for (const toolName of ["youtube_shorts_search", "facebook_reels_search"]) {
    const { properties } = listTools().find(({ name }) => name === toolName).inputSchema;
    for (const name of ["query", "collectionMode", "resultLimit", "save_dir"]) assert.ok(properties[name], `${toolName}.${name}`);
    assert.equal(properties.targetCount.default, 200);
    assert.equal(properties.targetCount.maximum, 200);
  }
});

test("new platform routes point browser onboarding at the correct sites", () => {
  assert.match(serverSource, /youtube_shorts_search[\s\S]{0,180}youtube\.com/);
  assert.match(serverSource, /facebook_reels_search[\s\S]{0,180}facebook\.com/);
});

test("npm package includes both localized distribution Skill roots", () => {
  assert.ok(packageJson.files.includes("distribution-skills"));
  assert.ok(packageJson.files.includes("distribution-skills-zh-CN"));
});

test("action result envelopes preserve metadata and distinguish hard failures", () => {
  const {
    createActionResultEnvelope,
    isHardActionResultFailure,
    normalizeActionResult
  } = require(path.join(projectRoot, "action-result.js"));

  const partial = createActionResultEnvelope({
    data: [{ id: "1" }],
    meta: { status: "partial", reason: "detail_failed" },
    errorCode: "DETAIL_PARTIAL",
    errorMessage: "部分详情失败"
  });
  assert.deepEqual(partial, {
    data: [{ id: "1" }],
    meta: { status: "partial", reason: "detail_failed" },
    errorCode: "DETAIL_PARTIAL",
    errorMessage: "部分详情失败"
  });
  assert.equal(isHardActionResultFailure(partial), false);

  const failed = createActionResultEnvelope({
    data: [],
    meta: { status: "empty", reason: "not_logged_in" },
    errorCode: "NOT_LOGGED_IN",
    errorMessage: "请先登录"
  });
  assert.equal(isHardActionResultFailure(failed), true);

  assert.deepEqual(normalizeActionResult([{ id: "legacy" }]), {
    data: [{ id: "legacy" }]
  });
});
