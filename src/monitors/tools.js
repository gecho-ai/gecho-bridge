"use strict";

// 监控的 MCP 工具：转换参数、调用 Bridge 的 /monitors 接口，再写成文字和页面数据。

const { describeEntity } = require("../results/entities");
const { describeChange } = require("../results/tools");
const { MAX_TARGETS } = require("./monitor");

// 只监控会变化、且重复采集有意义的内容。
const TOOLS = [
  "amazon_product", "tiktok_product", "ecommerce_product", "tiktok_influencer",
  "tiktok_search", "tiktok_shop_search", "x_search", "amazon_search", "ecommerce_search"
];
const DEFAULT_COUNT = 20;
const DEFAULT_TIME = "09:00";
const TIMEOUT_MS = 15000;
const DAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const timeProperty = { type: "string", pattern: "^\\d{2}:\\d{2}$", description: `本地时间 HH:mm，默认 ${DEFAULT_TIME}` };
const daysProperty = { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, description: "每周哪几天，0 是周日，6 是周六；不传表示每天" };
const monitorIdProperty = { type: "string", description: "监控编号，来自 create_monitor 或 list_monitors" };

const MONITOR_TOOLS = [
  {
    name: "create_monitor",
    description: "新建监控：每天或每周自动采集同样的目标，并和上一次对比，适合关注商品的价格、评分、评价数和销量，达人的新视频，或关键词下的新内容。到时间会打开用户的浏览器采集；电脑或 Bridge 当时没有运行，会在下次启动后补一次。只在用户明确要求持续关注时使用，并告诉用户采集时间和目标。",
    inputSchema: {
      type: "object",
      properties: {
        tool: { type: "string", enum: TOOLS, description: "每次执行的采集工具" },
        targets: { type: "array", minItems: 1, maxItems: MAX_TARGETS, items: { type: "string", minLength: 1 }, description: `目标列表，最多 ${MAX_TARGETS} 个：商品链接、达人用户名或关键词` },
        args: { type: "object", description: "每个目标共用的其他参数，与 tool 本身的参数相同，例如 { \"marketplace\": \"de\" }；列表类工具不传数量时采集 20 条" },
        name: { type: "string", maxLength: 80, description: "可选，监控名称" },
        time: timeProperty,
        days: daysProperty
      },
      required: ["tool", "targets"],
      additionalProperties: false
    }
  },
  {
    name: "list_monitors",
    description: "查看监控和最近一次的变化。传 monitorId 可以看单个监控的历次记录。",
    inputSchema: { type: "object", properties: { monitorId: monitorIdProperty }, additionalProperties: false }
  },
  {
    name: "update_monitor",
    description: "管理监控：pause 暂停、resume 恢复、run 立即采集一次、edit 修改名称或时间、delete 删除。删除不能撤销，先向用户确认；已采集的结果会保留。",
    inputSchema: {
      type: "object",
      properties: {
        monitorId: monitorIdProperty,
        action: { type: "string", enum: ["pause", "resume", "run", "edit", "delete"] },
        name: { type: "string", maxLength: 80, description: "仅 edit" },
        time: timeProperty,
        days: daysProperty
      },
      required: ["monitorId", "action"],
      additionalProperties: false
    }
  }
];

const isMonitorTool = (toolName) => MONITOR_TOOLS.some(({ name }) => name === toolName);

const toSchedule = (time = DEFAULT_TIME, days) => ({ type: days?.length ? "weekly" : "daily", time, ...(days?.length ? { days } : {}) });

const formatTime = (iso) => new Date(iso).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const describeSchedule = ({ type, time, days }) => `${type === "daily" ? "每天" : days.map((day) => DAY_NAMES[day]).join("、")} ${time}`;

const PAUSED = { FAILED_REPEATEDLY: "已暂停（连续 3 次失败，请检查平台登录后恢复）" };

function describeState({ enabled, running, nextRunAt, pausedReason }) {
  if (running) return "正在采集";
  return enabled ? `下次 ${formatTime(nextRunAt)}` : PAUSED[pausedReason] || "已暂停";
}

function describeTarget({ target, status, errorCode, errorMessage, baseline, resultId, counts, added = [], changed = [], hasUpdate }) {
  if (!resultId) return [`  - ${target}：没有采到（${errorCode || errorMessage || status}）`];
  if (baseline) return [`  - ${target}：首次采集，作为以后对比的基准（${resultId}）`];
  if (!hasUpdate && !counts.changed) return [`  - ${target}：没有变化`];
  return [
    `  - ${target}（${resultId}）：变化 ${counts.changed} 条，新增 ${counts.added} 条`,
    ...changed.map((change) => `    ${describeChange(change)}`),
    ...added.map((entity) => `    新增 ${describeEntity(entity)}`)
  ];
}

const RUN_STATUS = { completed: "已完成", running: "正在采集", failed: "失败", skipped: "已跳过" };

function describeRun({ startedAt, status, errorCode, error, report }) {
  const reason = status === "failed" ? `：${error}${errorCode ? `（${errorCode}）` : ""}` : "";
  return [`${formatTime(startedAt)} ${RUN_STATUS[status] || status}${reason}`, ...(report?.targets || []).flatMap(describeTarget)].join("\n");
}

function describeMonitor(monitor) {
  const targets = monitor.targets.slice(0, 5).join("、") + (monitor.targets.length > 5 ? ` 等 ${monitor.targets.length} 个` : "");
  return [
    `【${monitor.name}】${monitor.id}`,
    `${describeSchedule(monitor.schedule)}，${describeState(monitor)}；${monitor.tool}：${targets}`,
    ...(monitor.runs.length ? monitor.runs.map(describeRun) : ["还没有采集过"])
  ].join("\n");
}

const toResult = (text, monitors) => ({ content: [{ type: "text", text }], structuredContent: { kind: "monitors", monitors } });

/** 列表类工具默认数量偏大，每天重复采集时收小。 */
function withDefaultCount(tool, args, argumentNames) {
  return /_product$/.test(tool) || !argumentNames(tool).includes("targetCount") ? args : { targetCount: DEFAULT_COUNT, ...args };
}

function toCreateBody({ tool, targets, args, name, time, days }, { toItems, argumentNames }) {
  if (!TOOLS.includes(tool)) throw new Error(`tool 必须是 ${TOOLS.join("、")} 之一。`);
  return { tool, name, schedule: toSchedule(time, days), items: toItems(tool, targets, withDefaultCount(tool, args, argumentNames)) };
}

/** 只改时间或日期时，另一项保持不变。 */
function toEdit({ name, time, days }, { schedule }) {
  if (name === undefined && time === undefined && days === undefined) throw new Error("edit 需要传 name、time 或 days。");
  const changed = time !== undefined || days !== undefined;
  return { name, ...(changed ? { schedule: { ...toSchedule(time ?? schedule.time, days ?? schedule.days), timezone: schedule.timezone } } : {}) };
}

/** toItems 转换采集参数；send 请求 Bridge。 */
async function callMonitorTool(toolName, args, { toItems, argumentNames, send }) {
  const call = async (pathname, method = "GET", body) => {
    const response = await send(pathname, { method, body, timeoutMs: TIMEOUT_MS });
    if (response.ok) return response.body;
    // 旧版 Bridge 没有这个接口。
    if (response.body.error === "Not found") throw new Error("正在运行的 Bridge 版本较旧，不支持监控，请更新后重试。");
    throw new Error(response.body.error || `HTTP ${response.statusCode}`);
  };
  const input = args && typeof args === "object" ? args : {};

  if (toolName === "create_monitor") {
    const { monitor } = await call("/monitors", "POST", toCreateBody(input, { toItems, argumentNames }));
    return toResult(`✅ 已新建监控。首次采集作为基准，之后每次和上一次对比；现在就想采集可以用 update_monitor 的 run。\n${describeMonitor(monitor)}`, [monitor]);
  }

  const monitorId = String(input.monitorId || "").trim();
  const pathname = `/monitors/${encodeURIComponent(monitorId)}`;
  if (toolName === "list_monitors") {
    if (monitorId) {
      const { monitor } = await call(pathname);
      return toResult(describeMonitor(monitor), [monitor]);
    }
    const { monitors } = await call("/monitors");
    return toResult(monitors.length ? monitors.map(describeMonitor).join("\n\n") : "还没有监控。用户想持续关注商品、达人或关键词时，可以用 create_monitor 新建。", monitors);
  }

  if (!monitorId) throw new Error("monitorId 不能为空");
  const actions = {
    pause: ["已暂停", () => call(pathname, "PATCH", { enabled: false })],
    resume: ["已恢复", () => call(pathname, "PATCH", { enabled: true })],
    run: ["已开始采集，稍后用 list_monitors 查看结果", () => call(`${pathname}/run`, "POST")],
    edit: ["已修改", async () => call(pathname, "PATCH", toEdit(input, (await call(pathname)).monitor))],
    delete: ["已删除", () => call(pathname, "DELETE")]
  };
  if (!Object.hasOwn(actions, input.action || "")) throw new Error(`action 必须是 ${Object.keys(actions).join("、")} 之一。`);
  const [label, run] = actions[input.action];
  const { monitor } = await run();
  if (input.action === "delete") return toResult(`✅ 已删除监控「${monitor.name}」，采集过的结果仍然保留。`, (await call("/monitors")).monitors);
  return toResult(`✅ ${label}。\n${describeMonitor(monitor)}`, [monitor]);
}

module.exports = { MONITOR_TOOLS, callMonitorTool, isMonitorTool };
