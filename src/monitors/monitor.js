"use strict";

// 监控的内容和校验：定时对固定的几个目标重复同一种采集。
// 字段与定时任务存储约定一致，时间计算和补跑规则直接沿用。

const { calculateNextRunAtMs, normalizeMisfirePolicy, normalizeSchedule } = require("../../scheduled-task");

const MAX_TARGETS = 20;
const MAX_MONITORS = 20;
/** 所有启用的监控加起来，每次最多采集的目标数，避免触发平台限制。 */
const MAX_ACTIVE_TARGETS = 50;

function readItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_TARGETS) throw new Error(`监控目标必须是 1-${MAX_TARGETS} 个。`);
  return items.map((item) => {
    const target = String(item?.target || "").trim();
    if (!target || !item.action || !item.params || typeof item.params !== "object") throw new Error("监控目标无效。");
    return { target, action: String(item.action), params: item.params };
  });
}

/** input 是新建内容，或已有监控合并修改后的内容。 */
function normalizeMonitor(input = {}, { nowMs = Date.now() } = {}) {
  const items = readItems(input.items);
  const schedule = normalizeSchedule(input.schedule);
  if (schedule.type === "once") throw new Error("监控只支持每天或每周。");
  const tool = String(input.tool || "");
  const enabled = input.enabled !== false;
  return {
    taskRef: String(input.taskRef || ""),
    taskVersion: 1,
    name: String(input.name || "").trim().slice(0, 80) || `${tool}：${items[0].target}`.slice(0, 80),
    tool,
    items,
    schedule,
    // 电脑或 Bridge 当时没有运行，下次启动后补一次。
    ...normalizeMisfirePolicy({ misfirePolicy: "run_once" }),
    // 恢复之后才重新计算连续失败次数。
    resumedAt: Number(input.resumedAt) || 0,
    pausedReason: enabled ? "" : String(input.pausedReason || ""),
    enabled,
    status: enabled ? "scheduled" : "paused",
    nextRunAt: enabled ? new Date(calculateNextRunAtMs(schedule, nowMs)).toISOString() : null
  };
}

/** 新建或恢复之前检查总量；monitor 是即将启用的那一个。 */
function assertCapacity(monitors, monitor) {
  const others = monitors.filter(({ id }) => id !== monitor.id);
  if (others.length >= MAX_MONITORS) throw new Error(`最多保存 ${MAX_MONITORS} 个监控，请先删除不用的。`);
  const targets = others.filter(({ enabled }) => enabled).reduce((total, { items }) => total + items.length, monitor.items.length);
  if (targets > MAX_ACTIVE_TARGETS) throw new Error(`启用的监控合计最多 ${MAX_ACTIVE_TARGETS} 个目标，请减少目标或暂停其他监控。`);
}

module.exports = { MAX_TARGETS, assertCapacity, normalizeMonitor };
