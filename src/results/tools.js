"use strict";

// 采集之后使用的工具：读取、列出、对比结果，保存用户勾选。只读写本机已有的采集记录。

const { METRICS, METRIC_NAMES, describeEntity, toEntity, valueOf } = require("./entities");
const { compareRecords } = require("./compare");
const { listResults, readPrevious, readResult, readSelection, saveSelection, targetOf } = require("./store");

const SORT_FIELDS = [...METRIC_NAMES, "price", "publishedAt"];
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_TEXT_LENGTH = 40000;
const MAX_FIELD_LENGTH = 1000;
const MAX_COMPARED = 20;

const resultIdProperty = { type: "string", description: "采集结果编号，来自采集工具或 list_results，例如 r1a2b3c4d5e6f" };

const RESULT_TOOLS = [
  {
    name: "get_result",
    description: "读取已采集的结果，不会重新打开网页。可以筛选、排序、翻页，也可以用 fields 读取摘要里没有的原始字段。用户说“分析我选的”时，传 selectionId=latest，只使用用户勾选的内容。",
    inputSchema: {
      type: "object",
      properties: {
        resultId: resultIdProperty,
        selectionId: { type: "string", description: "页面勾选的编号；latest 表示最近一次勾选。传了它就不用传 resultId" },
        fields: { type: "array", items: { type: "string" }, maxItems: 30, description: "需要的原始字段名；不传时返回摘要，并列出可用字段" },
        contains: { type: "string", description: "只保留标题、正文、作者或店铺包含这段文字的条目" },
        sortBy: { type: "string", enum: SORT_FIELDS, description: "排序字段；没有采到该数值的条目排在最后" },
        order: { type: "string", enum: ["desc", "asc"], description: "默认 desc" },
        minValue: { type: "number", description: "只保留 sortBy 字段不小于此值的条目，需同时传 sortBy" },
        maxValue: { type: "number", description: "只保留 sortBy 字段不大于此值的条目，需同时传 sortBy" },
        offset: { type: "integer", minimum: 0, description: "从第几条开始，默认 0" },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, description: `返回条数，默认 ${DEFAULT_LIMIT}，最多 ${MAX_LIMIT}` }
      },
      additionalProperties: false
    }
  },
  {
    name: "list_results",
    description: "列出本机最近的采集结果和编号。用户提到之前采集过的内容时先用它查找，避免重复采集。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "只看关键词、链接或账号包含这段文字的结果" },
        platform: { type: "string", description: "只看某个平台，例如 tiktok、amazon、x、youtube、reddit、shopee" },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "默认 10，最多 50" }
      },
      additionalProperties: false
    }
  },
  {
    name: "compare_results",
    description: "对比同一目标的两次采集：新增、不再出现，以及价格、销量、播放、点赞等变化。只传 resultId 时，自动和条件相同的上一次采集对比。",
    inputSchema: {
      type: "object",
      properties: {
        resultId: { ...resultIdProperty, description: "较新的一次采集编号" },
        baseResultId: { ...resultIdProperty, description: "可选，较早的一次采集编号" }
      },
      required: ["resultId"],
      additionalProperties: false
    }
  },
  {
    name: "save_selection",
    description: "供工作台页面保存用户的勾选。",
    inputSchema: {
      type: "object",
      properties: {
        resultId: resultIdProperty,
        indexes: { type: "array", items: { type: "integer", minimum: 0 }, minItems: 1, maxItems: 500, description: "勾选条目在结果中的位置" }
      },
      required: ["resultId", "indexes"],
      additionalProperties: false
    }
  }
];

const textResult = (text, structuredContent) => ({ content: [{ type: "text", text }], ...(structuredContent ? { structuredContent } : {}) });

function readInteger(value, name, { min, max, fallback }) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} 必须是 ${min}-${max} 的整数。`);
  return value;
}

const describeSource = (record) => `${record.action}「${targetOf(record)}」，${String(record.savedAt || "").slice(0, 16).replace("T", " ")} UTC 采集`;

/** 页面和文字共用的来源信息。 */
function sourceOf(record) {
  return { action: record.action, target: targetOf(record), collectedAt: String(record.savedAt || "") };
}

function selectItems(record, indexes, args) {
  const chosen = indexes && new Set(indexes);
  const text = String(args.contains || "").trim().toLowerCase();
  const { sortBy, minValue, maxValue } = args;
  if (sortBy !== undefined && !SORT_FIELDS.includes(sortBy)) throw new Error(`sortBy 必须是 ${SORT_FIELDS.join("、")} 之一。`);
  if (!sortBy && (minValue !== undefined || maxValue !== undefined)) throw new Error("minValue 和 maxValue 需要同时传 sortBy。");

  const items = record.data
    .map((item, index) => ({ item, index, entity: toEntity(item, index, record.action), value: sortBy ? valueOf(item || {}, sortBy) : null }))
    .filter(({ item, index }) => item && item.error !== true && (!chosen || chosen.has(index)))
    .filter(({ item, entity }) => !text || (entity
      ? [entity.title, entity.body, entity.author, entity.shop].join("\n") : JSON.stringify(item)).toLowerCase().includes(text))
    .filter(({ value }) => (minValue === undefined || (value !== null && value >= minValue)) && (maxValue === undefined || (value !== null && value <= maxValue)));
  if (!sortBy) return items;
  const direction = args.order === "asc" ? 1 : -1;
  return items.sort((a, b) => (a.value === null) - (b.value === null) || (a.value - b.value) * direction);
}

/** 过长的字段截断并注明，避免一条内容占满上下文。 */
const shorten = (value) => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text !== undefined && text.length > MAX_FIELD_LENGTH ? `${text.slice(0, MAX_FIELD_LENGTH)}…（已截断，原长 ${text.length}）` : value;
};

function describeItem({ item, index, entity }, fields) {
  if (!fields && entity) return describeEntity(entity);
  const names = fields || Object.keys(item);
  return JSON.stringify({ "#": index + 1, ...Object.fromEntries(names.filter((name) => Object.hasOwn(item, name)).map((name) => [name, shorten(item[name])])) });
}

async function getResult(dataDir, args) {
  const selection = args.selectionId ? await readSelection(dataDir, args.selectionId) : null;
  const record = await readResult(dataDir, selection?.resultId || args.resultId);
  const fields = Array.isArray(args.fields) && args.fields.length ? args.fields.map(String) : null;
  const offset = readInteger(args.offset, "offset", { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 });
  const limit = readInteger(args.limit, "limit", { min: 1, max: MAX_LIMIT, fallback: DEFAULT_LIMIT });
  const items = selectItems(record, selection?.indexes, args);
  const page = items.slice(offset, offset + limit);

  const lines = [];
  let length = 0;
  for (const entry of page) {
    const line = describeItem(entry, fields);
    if (lines.length && length + line.length > MAX_TEXT_LENGTH) break;
    lines.push(line);
    length += line.length;
  }
  const next = offset + lines.length;
  const available = [...new Set(record.data.slice(0, 5).flatMap((item) => Object.keys(item || {})))];
  const text = [
    `结果 ${record.resultId}：${describeSource(record)}，共 ${record.data.length} 条${selection ? `，用户勾选了 ${selection.indexes.length} 条` : ""}。`,
    items.length === record.data.length || selection ? "" : `符合条件 ${items.length} 条。`,
    lines.length ? lines.join("\n") : "没有符合条件的内容。",
    next < items.length ? `还有 ${items.length - next} 条，继续读取请传 offset=${next}。` : "",
    fields ? "" : `可用的原始字段：${available.join("、")}`
  ].filter(Boolean).join("\n");
  return textResult(text, collectionPage(record, { entries: page, total: items.length, offset }));
}

/** 结果页数据。entries 省略时取前若干条；无法识别的数据没有页面。 */
function collectionPage(record, { entries, total = record.data.length, offset = 0 } = {}) {
  const items = entries ? entries.map(({ entity }) => entity) : record.data.slice(0, DEFAULT_LIMIT).map((item, index) => toEntity(item, index, record.action));
  const known = items.filter(Boolean);
  if (items.length && !known.length) return null;
  return {
    kind: "collection",
    resultId: record.resultId,
    source: sourceOf(record),
    items: known,
    total,
    offset,
    meta: record.meta ? { status: String(record.meta.status || ""), reason: String(record.meta.reason || "") } : null
  };
}

async function listRecent(dataDir, args) {
  const text = String(args.query || "").trim().toLowerCase();
  const platform = String(args.platform || "").trim().toLowerCase();
  const results = await listResults(dataDir, {
    limit: readInteger(args.limit, "limit", { min: 1, max: 50, fallback: 10 }),
    match: (record) => (!platform || record.action.toLowerCase().startsWith(`${platform}_`)) && (!text || targetOf(record).toLowerCase().includes(text))
  });
  const lines = results.map((result) => `${result.resultId}｜${result.action}｜${result.target}｜${result.count} 条｜${String(result.collectedAt).slice(0, 16).replace("T", " ")} UTC${result.status === "partial" ? "｜部分结果" : ""}`);
  return textResult(lines.length ? `最近的采集结果：\n${lines.join("\n")}\n用 get_result 读取内容，用 compare_results 对比变化。` : "没有找到采集结果。", { kind: "recent", results });
}

function describeChange({ entity, changes }) {
  const parts = changes.map(({ name, before, after }) => `${name === "price" ? "价格" : METRICS[name].label} ${before} → ${after}`);
  return `- ${entity.title.slice(0, 80)}：${parts.join("，")}${entity.url ? `｜${entity.url}` : ""}`;
}

function describeGroup(title, entries, describe) {
  if (!entries.length) return "";
  const more = entries.length > MAX_COMPARED ? `\n（只列出前 ${MAX_COMPARED} 条）` : "";
  return `${title} ${entries.length} 条：\n${entries.slice(0, MAX_COMPARED).map(describe).join("\n")}${more}`;
}

async function compareResults(dataDir, args) {
  const current = await readResult(dataDir, args.resultId);
  const previous = args.baseResultId ? await readResult(dataDir, args.baseResultId) : await readPrevious(dataDir, current);
  if (!previous) return textResult(`结果 ${current.resultId} 没有条件相同的更早采集，无法对比。再次采集同一目标后就可以对比。`, { kind: "comparison", resultId: current.resultId, available: false });
  if (previous.action !== current.action) throw new Error("两次采集的类型不同，无法对比。");

  const { added, removed, changed, matched } = compareRecords(previous, current);
  const partial = [previous, current].some(({ meta }) => meta?.status === "partial") || previous.data.length !== current.data.length;
  const text = [
    `对比 ${describeSource(previous)}（${previous.data.length} 条）与 ${String(current.savedAt).slice(0, 16).replace("T", " ")} UTC（${current.data.length} 条），两次都出现 ${matched} 条。`,
    describeGroup("数值变化", changed, describeChange),
    describeGroup("新增", added, describeEntity),
    describeGroup("不再出现", removed, describeEntity),
    added.length || removed.length || changed.length ? "" : "没有发现变化。",
    partial ? "注意：两次采集的数量或完整程度不同，“新增”和“不再出现”可能只是没有采到，不代表上架或下架。"
      : removed.length && "注意：“不再出现”只表示这次结果里没有，不一定已下架。"
  ].filter(Boolean).join("\n\n");
  const limited = (entries) => entries.slice(0, MAX_COMPARED);
  return textResult(text, {
    kind: "comparison", available: true, resultId: current.resultId, baseResultId: previous.resultId,
    source: sourceOf(current), baseCollectedAt: String(previous.savedAt || ""), matched, partial,
    counts: { changed: changed.length, added: added.length, removed: removed.length },
    changed: limited(changed), added: limited(added), removed: limited(removed)
  });
}

async function storeSelection(dataDir, { resultId, indexes }) {
  const record = await readResult(dataDir, resultId);
  if (!Array.isArray(indexes) || !indexes.length || indexes.some((index) => !Number.isInteger(index) || index < 0 || index >= record.data.length)) throw new Error("indexes 无效。");
  const selection = await saveSelection(dataDir, { resultId, indexes: [...new Set(indexes)] });
  return textResult(`已保存 ${selection.indexes.length} 条勾选：${selection.selectionId}`, { kind: "selection", ...selection });
}

const HANDLERS = { get_result: getResult, list_results: listRecent, compare_results: compareResults, save_selection: storeSelection };

const isResultTool = (toolName) => Object.hasOwn(HANDLERS, toolName);
const callResultTool = (toolName, args, dataDir) => HANDLERS[toolName](dataDir, args && typeof args === "object" ? args : {});

module.exports = { DEFAULT_LIMIT, RESULT_TOOLS, callResultTool, collectionPage, describeChange, isResultTool };
