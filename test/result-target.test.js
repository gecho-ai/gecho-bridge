const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { resolveResultTarget } = require("../result-target");

test("results go to a folder, a new file, or a file created earlier", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-target-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, "data");
  const resolve = (saveDir) => resolveResultTarget({ saveDir, dataDir, fileName: "a_results.json" });
  const fallback = path.join(dataDir, "a_results.json");
  assert.deepEqual(resolve(undefined), { savePath: fallback, warning: "" });
  assert.deepEqual(resolve(root), { savePath: path.join(root, "a_results.json"), warning: "" });

  const file = path.join(root, "out.JSON");
  assert.deepEqual(resolve(file), { savePath: file, warning: "" });
  fs.writeFileSync(file, "[]");
  assert.deepEqual(resolve(file), { savePath: file, warning: "" });

  const mine = path.join(root, "mine.json");
  fs.writeFileSync(mine, "{}");
  assert.equal(resolve(mine).savePath, fallback);
  assert.match(resolve(mine).warning, /没有覆盖/);

  // 自己的文件被换成指向别处的链接后，不再当作自己的。
  fs.rmSync(file);
  fs.symlinkSync(mine, file);
  assert.equal(resolve(file).savePath, fallback);
});
