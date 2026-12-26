const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { withCheckedCounts } = require("../collect-limits");
const { createAttemptTimer } = require("../attempt-timer");
const { createEventLog } = require("../event-log");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("counts are passed through, and invalid ones are rejected before a browser is opened", () => {
  assert.deepEqual(withCheckedCounts("tiktok_search", { query: "a", targetCount: "300" }), { query: "a", targetCount: 300 });
  assert.deepEqual(withCheckedCounts("tiktok_search", { query: "a" }), { query: "a" });
  assert.equal(withCheckedCounts("tiktok_video", { url: "u", targetCount: 0 }).targetCount, 0);
  for (const targetCount of [0, -1, 1.5, 1001, "abc"]) assert.throws(() => withCheckedCounts("x_search", { targetCount }), /targetCount/);
});

test("Amazon search accepts either a number of products or a number of pages", () => {
  assert.deepEqual(withCheckedCounts("amazon_search", { query: "a", targetCount: 50 }), { query: "a", targetPages: 4, itemLimit: 50 });
  assert.deepEqual(withCheckedCounts("amazon_search", { query: "a", targetPages: 12 }), { query: "a", targetPages: 12 });
  assert.equal(withCheckedCounts("amazon_search", { targetCount: 1000 }).targetPages, 20);
  assert.throws(() => withCheckedCounts("amazon_search", { targetPages: 21 }), /targetPages/);
});

test("time spent waiting for the user does not count towards the timeout", async () => {
  let expired = 0;
  const timer = createAttemptTimer(60, () => { expired++; });
  timer.pause();
  await wait(120);
  assert.equal(expired, 0);
  timer.resume();
  await wait(120);
  assert.equal(expired, 1);
  const stopped = createAttemptTimer(20, () => { expired++; });
  stopped.stop();
  stopped.resume();
  await wait(50);
  assert.equal(expired, 1);
});

test("only lasting events are written and the file is rotated", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-events-"));
  const file = path.join(dir, "events.jsonl");
  const log = createEventLog(file, 40);
  log({ event: "extension_progress" });
  log({ event: "action_dispatched", action: "etsy_search" });
  await log({ event: "action_timeout", action: "etsy_search" });
  assert.match(fs.readFileSync(`${file}.1`, "utf8"), /action_dispatched/);
  assert.match(fs.readFileSync(file, "utf8"), /^\{"event":"action_timeout"/);
  assert.doesNotMatch(fs.readFileSync(`${file}.1`, "utf8"), /progress/);
  fs.rmSync(dir, { recursive: true });
});
