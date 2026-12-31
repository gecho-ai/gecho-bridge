"use strict";

// 监控在 Bridge 里的运行：到点采集、生成报告，并提供本机接口。

const path = require("node:path");
const { allowedConcurrency } = require("../../batch-collect");
const { openScheduledTaskStore } = require("../../scheduled-task-store");
const { ScheduledTaskScheduler } = require("../../scheduled-task-scheduler");
const { assertCapacity, normalizeMonitor } = require("./monitor");
const { buildReport } = require("./report");

const STORE_FILE = ".monitors.json";
const MAX_RUNS = 30;
const CONCURRENCY = 2;
/** 连续失败多半是登录失效或平台限制，继续重试只会更糟。 */
const MAX_FAILURES = 3;
/** 启动后先等浏览器扩展重新连上，再补跑错过的监控。 */
const START_DELAY_MS = 60000;
const RECENT_MS = 86400000;

const isUsable = ({ status }) => status === "ok" || status === "partial";
const trailingFailures = (runs) => {
  const last = runs.findLastIndex((run) => run.status !== "failed");
  return runs.length - 1 - last;
};

function createMonitorRuntime({ dataDir, startBatch, trace = () => {}, startDelayMs = START_DELAY_MS }) {
  const store = openScheduledTaskStore({ filePath: path.join(dataDir, STORE_FILE), maxRuns: MAX_RUNS, normalize: normalizeMonitor });
  const scheduler = new ScheduledTaskScheduler({ store, dispatchTask: collect, onError: (error) => console.error(`Monitor failed: ${error.message}`) });
  let startTimer = null;

  /** 由调度器调用；抛错表示这次失败。 */
  async function collect(monitor, run) {
    const { jobId, finished } = startBatch({ tool: monitor.tool, items: monitor.items, concurrency: allowedConcurrency(monitor.tool, CONCURRENCY) });
    trace("monitor_started", { monitorId: monitor.id, jobId, targets: monitor.items.length });
    const results = await finished;
    const report = await buildReport(dataDir, results);
    store.updateRun(monitor.id, run.id, { jobId, report });
    trace("monitor_finished", { monitorId: monitor.id, jobId, hasUpdate: report.hasUpdate });
    if (results.some(isUsable)) return { accepted: true };

    const failed = results.find((result) => result.errorCode) || {};
    pauseAfterFailures(monitor.id);
    throw Object.assign(new Error(failed.errorMessage || "所有目标都没有采集成功"), { code: failed.errorCode || "MONITOR_FAILED" });
  }

  function pauseAfterFailures(id) {
    const current = store.get(id);
    // 本次还没有记为失败，所以加一。
    if (!current || trailingFailures(current.runs.slice(0, -1).filter((run) => run.startedAt >= current.resumedAt)) + 1 < MAX_FAILURES) return;
    store.updateRuntime(id, { enabled: false, status: "paused", nextRunAt: null, pausedReason: "FAILED_REPEATEDLY" });
  }

  /** 上次运行时中断的记录不会再更新，改成失败。 */
  function closeInterruptedRuns() {
    for (const { id, runs } of store.list()) {
      for (const run of runs) {
        if (run.status === "dispatching") store.updateRun(id, run.id, { status: "failed", errorCode: "INTERRUPTED", error: "Bridge 在采集过程中退出" });
      }
    }
  }

  function toPublic(monitor, { runLimit = 1 } = {}) {
    const { id, name, tool, items, schedule, enabled, nextRunAt, pausedReason, runs } = monitor;
    return {
      id, name, tool, targets: items.map(({ target }) => target), schedule, enabled, nextRunAt: enabled ? nextRunAt : null,
      running: scheduler.activeTaskIds.has(id),
      pausedReason,
      runs: runs.slice(-runLimit).reverse().map((run) => ({
        status: run.status === "dispatched" ? "completed" : run.status === "dispatching" ? "running" : run.status,
        startedAt: new Date(run.startedAt).toISOString(), jobId: run.jobId || "",
        errorCode: run.errorCode || "", error: run.error || "", report: run.report || null
      }))
    };
  }

  function create(input) {
    // 先算出目标数再检查总量，超出时不写入。
    const taskRef = `monitor-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    assertCapacity(store.list(), normalizeMonitor({ ...input, taskRef }));
    return store.create({ ...input, taskRef, enabled: true });
  }

  function update(id, { name, schedule, enabled }) {
    const current = store.get(id);
    if (!current) return null;
    const patch = Object.fromEntries(Object.entries({ name, schedule, enabled }).filter(([, value]) => value !== undefined));
    if (enabled && !current.enabled) assertCapacity(store.list(), current);
    if (enabled && !current.enabled) patch.resumedAt = Date.now();
    return store.update(id, patch);
  }

  /** 立即采集一次，不等结束；进度从监控列表查看。 */
  function runNow(id) {
    if (scheduler.activeTaskIds.has(id)) throw Object.assign(new Error("这个监控正在采集。"), { statusCode: 409 });
    scheduler.runNow(id).catch((error) => console.error(`Monitor failed: ${error.message}`));
  }

  /** 处理 /monitors 请求；不是监控的请求返回 false。 */
  async function handleRequest(req, res, { pathname, readJsonBody, sendJson }) {
    const [, id, action] = pathname.match(/^\/monitors(?:\/([^/]+)(?:\/(run))?)?$/) || [null, null, null];
    if (!/^\/monitors(?:\/|$)/.test(pathname)) return false;
    try {
      if (!id && req.method === "GET") {
        sendJson(res, { monitors: store.list().map((monitor) => toPublic(monitor)) });
      } else if (!id && req.method === "POST" && pathname === "/monitors") {
        const monitor = create(await readJsonBody(req));
        scheduler.arm();
        sendJson(res, { monitor: toPublic(monitor) }, 201);
      } else if (!store.get(id)) {
        sendJson(res, { error: "找不到这个监控。" }, 404);
      } else if (action === "run" && req.method === "POST") {
        runNow(id);
        sendJson(res, { monitor: toPublic(store.get(id)) }, 202);
      } else if (!action && req.method === "GET") {
        sendJson(res, { monitor: toPublic(store.get(id), { runLimit: MAX_RUNS }) });
      } else if (!action && req.method === "PATCH") {
        const monitor = update(id, await readJsonBody(req));
        scheduler.arm();
        sendJson(res, { monitor: toPublic(monitor) });
      } else if (!action && req.method === "DELETE") {
        const monitor = store.get(id);
        store.remove(id);
        scheduler.arm();
        sendJson(res, { monitor: toPublic(monitor) });
      } else {
        sendJson(res, { error: "不支持的操作。" }, 405);
      }
    } catch (error) {
      sendJson(res, { error: error.message }, error.statusCode || 400);
    }
    return true;
  }

  /** 供 /ping 使用：总数，以及最近一天内有更新或失败的数量。 */
  function summary() {
    const monitors = store.list();
    const recent = monitors.map(({ lastRun }) => lastRun).filter((run) => run && Date.now() - run.startedAt < RECENT_MS);
    return {
      total: monitors.length,
      enabled: monitors.filter(({ enabled }) => enabled).length,
      updated: recent.filter((run) => run.report?.hasUpdate).length,
      failed: recent.filter((run) => run.status === "failed").length
    };
  }

  function start() {
    closeInterruptedRuns();
    startTimer = setTimeout(() => scheduler.start(), startDelayMs);
    startTimer.unref?.();
  }

  function stop() {
    clearTimeout(startTimer);
    scheduler.stop();
  }

  return { handleRequest, start, stop, summary };
}

module.exports = { createMonitorRuntime };
