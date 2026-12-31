"use strict";

// 把一次监控的采集结果和上一次对比，整理成变化报告。

const { compareRecords } = require("../results/compare");
const { readPrevious, readResult, resultIdOf } = require("../results/store");

const MAX_ENTRIES = 10;
const DAY_MS = 86400000;

const isPartial = ({ meta }) => meta?.status === "partial";

/**
 * 只有能确定是新的才算新增：有发布时间的看是否晚于上次采集（留一天余量），
 * 其余要求两次都完整、上次采的不比这次少，否则可能只是上次没有采到。
 */
function findAdded(added, previous, current) {
  const comparable = !isPartial(previous) && !isPartial(current) && previous.data.length >= current.data.length;
  const since = Date.parse(previous.savedAt) - DAY_MS;
  return added.filter(({ kind, publishedAt }) => {
    const time = kind === "content" ? Date.parse(publishedAt) : NaN;
    return Number.isFinite(time) ? time > since : comparable;
  });
}

/** 播放和点赞每天都会变，只有商品的数值变化和新增内容才值得提醒。 */
const hasUpdate = ({ added, changed }) => added.length > 0 || changed.some(({ entity }) => entity.kind === "product");

async function reportTarget(dataDir, { target, status, historyPath, errorCode, errorMessage }) {
  if (!historyPath) return { target, status, errorCode: errorCode || "", errorMessage: errorMessage || "" };
  const current = await readResult(dataDir, resultIdOf(historyPath));
  const previous = await readPrevious(dataDir, current);
  const base = { target, status, resultId: current.resultId, count: current.data.length };
  // 不报告“不再出现”：没有采到不等于下架或删除。
  if (!previous) return { ...base, baseline: true };
  const compared = compareRecords(previous, current);
  const added = findAdded(compared.added, previous, current);
  return {
    ...base,
    baseResultId: previous.resultId,
    baseCollectedAt: previous.savedAt,
    hasUpdate: hasUpdate({ added, changed: compared.changed }),
    counts: { changed: compared.changed.length, added: added.length },
    changed: compared.changed.slice(0, MAX_ENTRIES),
    added: added.slice(0, MAX_ENTRIES)
  };
}

/** results 是批量采集给出的每个目标的结果。 */
async function buildReport(dataDir, results) {
  const targets = [];
  for (const result of results) {
    targets.push(await reportTarget(dataDir, result).catch((error) => (
      { target: result.target, status: "failed", errorCode: "COMPARE_FAILED", errorMessage: error.message })));
  }
  return { hasUpdate: targets.some((target) => target.hasUpdate), targets };
}

module.exports = { buildReport };
