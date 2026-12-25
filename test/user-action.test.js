const assert = require("node:assert/strict");
const { test } = require("node:test");
const { toUserAction, findUserAction, userActionMessage } = require("../user-action");

test("waiting state is read from extension progress and cleared on resume", () => {
  const waiting = toUserAction({ stage: "waiting_user", reason: "login_required" }, "shopee_search");
  assert.equal(waiting.action, "shopee_search");
  assert.equal(waiting.reason, "login_required");
  assert.equal(toUserAction({ stage: "waiting_user", reason: "<script>" }, "x").reason, "blocked");
  for (const progress of [{ stage: "running" }, { progress: 10 }, undefined]) assert.equal(toUserAction(progress, "x"), null);
});

test("the pending task that needs the user is reported with a clear message", () => {
  const userAction = { action: "etsy_search", reason: "blocked", since: 1 };
  assert.equal(findUserAction([{ action: "a" }, { userAction }]), userAction);
  assert.equal(findUserAction(new Map().values()), null);
  assert.match(userActionMessage(userAction), /人机验证/);
  assert.match(userActionMessage({ reason: "login_required" }), /登录/);
  assert.equal(userActionMessage(null), "");
});
