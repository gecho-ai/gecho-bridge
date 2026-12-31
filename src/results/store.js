"use strict";

// 读取 Bridge 保存的历次采集（history/<目标>/<时间>.json）和用户在页面上的勾选。
// 编号由相对位置算出，不接受文件路径，因此只能读到采集结果；旧记录不需要迁移。

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const HISTORY_DIR = "history";
const SELECTION_DIR = "selections";
const MAX_SELECTIONS = 50;
const RESULT_ID = /^r[0-9a-f]{12}$/;
const SELECTION_ID = /^s[0-9a-f]{12}$/;

/** historyPath 是 Bridge 返回的历史文件；没有保存成功时返回空字符串。 */
function resultIdOf(historyPath) {
  if (!historyPath) return "";
  const file = String(historyPath).split(/[\\/]/).slice(-2).join("/");
  return `r${crypto.createHash("sha256").update(file).digest("hex").slice(0, 12)}`;
}

const readNames = (dir, withFileTypes) => fs.promises.readdir(dir, { withFileTypes }).catch(() => []);

/** 全部记录，最新在前。文件名就是保存时间，不用打开文件。 */
async function listFiles(dataDir) {
  const root = path.join(dataDir, HISTORY_DIR);
  const folders = (await readNames(root, true)).filter((entry) => entry.isDirectory());
  const groups = await Promise.all(folders.map(async ({ name: folder }) => (await readNames(path.join(root, folder)))
    .filter((name) => name.endsWith(".json"))
    .map((name) => ({ folder, name, file: path.join(root, folder, name) }))));
  return groups.flat().sort((a, b) => b.name.localeCompare(a.name));
}

async function readRecord({ file }) {
  const record = JSON.parse(await fs.promises.readFile(file, "utf8"));
  if (!Array.isArray(record?.data)) throw new Error("结果文件内容不完整");
  return { ...record, action: String(record.action || ""), params: record.params || {}, resultId: resultIdOf(file) };
}

async function readResult(dataDir, resultId) {
  if (!RESULT_ID.test(String(resultId))) throw new Error("resultId 无效，请使用采集结果或 list_results 给出的编号。");
  const entry = (await listFiles(dataDir)).find(({ file }) => resultIdOf(file) === resultId);
  if (!entry) throw new Error(`找不到结果 ${resultId}，它可能已被删除，或保存在另一个数据目录。`);
  return readRecord(entry);
}

const targetOf = ({ params }) => String(params.query || params.uniqueId || params.product_url || params.url || params.domain || params.seller_id || "");

/** 最近的记录。match 对记录内容再筛选。 */
async function listResults(dataDir, { limit, match = () => true }) {
  const results = [];
  for (const entry of await listFiles(dataDir)) {
    if (results.length >= limit) break;
    const record = await readRecord(entry).catch(() => null); // 个别文件损坏不影响其他记录
    if (!record || !match(record)) continue;
    results.push({
      resultId: record.resultId, action: record.action, target: targetOf(record), count: record.data.length,
      collectedAt: record.savedAt, status: record.meta?.status || "ok"
    });
  }
  return results;
}

// 只影响采集多少，不影响采集什么。
const AMOUNT_PARAMS = new Set(["targetCount", "targetPages", "itemLimit", "resultLimit", "candidateLimit", "timeBudgetMs", "includeComments", "collectionMode"]);
const conditionsOf = ({ action, params }) => JSON.stringify([action, ...Object.entries(params).filter(([name]) => !AMOUNT_PARAMS.has(name)).sort()]);

/** 同一目标、同样条件的上一次采集；没有时返回 null。 */
async function readPrevious(dataDir, record) {
  const conditions = conditionsOf(record);
  const files = await listFiles(dataDir);
  const current = files.findIndex(({ file }) => resultIdOf(file) === record.resultId);
  for (const entry of files.slice(current + 1).filter(({ folder }) => folder === files[current]?.folder)) {
    const previous = await readRecord(entry).catch(() => null);
    if (previous && conditionsOf(previous) === conditions) return previous;
  }
  return null;
}

async function listSelections(dir) {
  const names = (await readNames(dir)).filter((name) => SELECTION_ID.test(name.replace(/\.json$/, "")));
  const files = await Promise.all(names.map(async (name) => ({ file: path.join(dir, name), time: (await fs.promises.stat(path.join(dir, name))).mtimeMs })));
  return files.sort((a, b) => b.time - a.time).map(({ file }) => file);
}

async function saveSelection(dataDir, { resultId, indexes }) {
  const dir = path.join(dataDir, SELECTION_DIR);
  await fs.promises.mkdir(dir, { recursive: true });
  const selection = { selectionId: `s${crypto.randomBytes(6).toString("hex")}`, resultId, indexes, savedAt: new Date().toISOString() };
  await fs.promises.writeFile(path.join(dir, `${selection.selectionId}.json`), JSON.stringify(selection), "utf8");
  const outdated = (await listSelections(dir)).slice(MAX_SELECTIONS);
  await Promise.all(outdated.map((file) => fs.promises.rm(file, { force: true })));
  return selection;
}

/** selectionId 为 latest 时读取最近一次勾选。 */
async function readSelection(dataDir, selectionId) {
  const dir = path.join(dataDir, SELECTION_DIR);
  if (selectionId !== "latest" && !SELECTION_ID.test(String(selectionId))) throw new Error("selectionId 无效。");
  const file = selectionId === "latest" ? (await listSelections(dir))[0] : path.join(dir, `${selectionId}.json`);
  const text = file && await fs.promises.readFile(file, "utf8").catch(() => "");
  if (!text) throw new Error("没有找到勾选记录，请用户先在 Gecho 页面上勾选。");
  return JSON.parse(text);
}

module.exports = { listResults, readPrevious, readResult, readSelection, resultIdOf, saveSelection, targetOf };
