"use strict";

// 对比同一目标的两次采集。

const { KIND_METRICS, toEntity, valueOf } = require("./entities");

/** 按平台编号对应；没有编号时用链接。 */
function indexById({ data, action }) {
  const items = new Map();
  data.forEach((item, index) => {
    const entity = toEntity(item, index, action);
    const key = entity && (entity.id || entity.url);
    if (key && !items.has(key)) items.set(key, { item, entity });
  });
  return items;
}

const changeRate = ({ before, after }) => Math.abs(after - before) / Math.max(Math.abs(before), 1);

function compareRecords(previous, current) {
  const before = indexById(previous);
  const after = indexById(current);
  const changed = [];
  for (const [key, { item, entity }] of after) {
    const old = before.get(key);
    if (!old) continue;
    const changes = ["price", ...KIND_METRICS[entity.kind]].map((name) => ({ name, before: valueOf(old.item, name), after: valueOf(item, name) }))
      // 任何一次没有采到就无法判断变化。
      .filter((change) => change.before !== null && change.after !== null && change.before !== change.after);
    if (changes.length) changed.push({ entity, changes });
  }
  const largest = ({ changes }) => Math.max(...changes.map(changeRate));
  return {
    added: [...after].filter(([key]) => !before.has(key)).map(([, { entity }]) => entity),
    removed: [...before].filter(([key]) => !after.has(key)).map(([, { entity }]) => entity),
    changed: changed.sort((a, b) => largest(b) - largest(a)),
    matched: [...after.keys()].filter((key) => before.has(key)).length
  };
}

module.exports = { compareRecords };
