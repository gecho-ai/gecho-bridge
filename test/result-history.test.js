const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { saveResultHistory } = require("../result-history");

test("collecting the same target again keeps every earlier result with its conditions", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-history-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const save = (now, id) => saveResultHistory({
    dataDir, now, fileName: "tiktok_search_cup_results.json", action: "tiktok_search",
    params: { query: "cup", save_dir: "/tmp/x", windowSlot: 1 }, data: [{ id }], meta: { status: "ok" }
  });
  const now = Date.UTC(2025, 11, 26, 8, 30, 0, 5);
  const files = [await save(now, "1"), await save(now, "2"), await save(now + 86_400_000, "3")];
  assert.deepEqual(files.map((file) => path.relative(dataDir, file)), [
    "20251226-083000-005.json", "20251226-083000-005-1.json", "20251227-083000-005.json"
  ].map((name) => path.join("history", "tiktok_search_cup", name)));
  assert.deepEqual(JSON.parse(fs.readFileSync(files[0], "utf8")), {
    action: "tiktok_search", params: { query: "cup" }, savedAt: "2025-12-26T08:30:00.005Z", count: 1, meta: { status: "ok" }, data: [{ id: "1" }]
  });
});

test("empty and failed results are not kept", async () => {
  const save = (data) => saveResultHistory({ dataDir: "/nonexistent", fileName: "a_results.json", action: "a", params: {}, data });
  assert.equal(await save([]), "");
  assert.equal(await save([{ error: true }]), "");
});
