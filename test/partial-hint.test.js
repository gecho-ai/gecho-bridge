const test = require("node:test");
const assert = require("node:assert");
const { partialHint } = require("../partial-hint");
const { toBatchItemResult, describeBatch } = require("../batch-collect");

test("incomplete results say what the user can do", () => {
  assert.equal(partialHint(undefined), "");
  assert.equal(partialHint({ status: "ok", pageHiddenMs: 20000 }), "");
  assert.equal(partialHint({ status: "partial", reason: "idle_limit" }), "");
  assert.match(partialHint({ status: "partial", reason: "idle_limit", pageHiddenMs: 20000 }), /遮住/);
  const item = { target: "a", ...toBatchItemResult({ data: [{ comment_list: ["x"] }], meta: { status: "partial", reason: "COMMENTS_NEED_SIGN_IN" } }) };
  assert.equal(describeBatch([item, { ...item, target: "b" }]).match(/💡/g).length, 1);
});
