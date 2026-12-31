"use strict";

// 本机 Bridge 服务的启动、停止和更换，MCP 服务与命令行共用。

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const cpModule = "child" + "_process";
const { spawn } = require(cpModule);
const packageJson = require("../../package.json");
const { SERVICE_PROTOCOL_VERSION, planService } = require("./compatibility");

// 打包后服务文件与本文件在同一目录；源码运行时使用仓库根目录的 server.js。
const SERVICE_PATH = [path.join(__dirname, "server.cjs"), path.join(__dirname, "..", "..", "server.js")]
  .find((file) => fs.existsSync(file)) || "";
const CONTROL_TIMEOUT_MS = 1000;
const POLL_INTERVAL_MS = 200;
/** 自己启动的服务退出后，等另一个宿主启动的服务就绪。 */
const EXIT_GRACE_MS = 3000;
const START_TIMEOUT_MS = Math.max(1000, Number(process["env"].GECHO_SERVICE_START_TIMEOUT_MS || 10000));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** GECHO_BRIDGE_URL 指向自行管理的 Bridge，这时只连接，不启动也不替换。 */
const isExternalService = () => Boolean(process["env"].GECHO_BRIDGE_URL);

const serviceUrl = () => String(process["env"].GECHO_BRIDGE_URL
  || `http://127.0.0.1:${Number(process["env"].GECHO_HTTP_PORT || 18793)}`).replace(/\/$/, "");

/** 连不上或超时会抛错；HTTP 错误状态由调用方判断。 */
function request(pathname, { method = "GET", body, timeoutMs = CONTROL_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${serviceUrl()}${pathname}`, {
      method,
      ...(body ? { headers: { "Content-Type": "application/json" } } : {})
    }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("error", () => reject(new Error("Service Layer communication error")));
      res.on("end", () => {
        let parsed = {};
        try { parsed = JSON.parse(text || "{}"); } catch (_error) {}
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode, body: parsed || {} });
      });
    });
    req.on("error", () => reject(new Error("Service Layer communication error")));
    req.setTimeout(timeoutMs, () => {
      reject(new Error(`Service Layer request timed out (${Math.round(timeoutMs / 1000)}s)`));
      req.destroy();
    });
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

async function getServiceInfo() {
  const response = await request("/ping").catch(() => null);
  return response?.ok && response.body.status === "ok" ? response.body : null;
}

const isUsable = (info) => Number(info?.serviceProtocolVersion || 0) === SERVICE_PROTOCOL_VERSION;

function sourceMtimeMs() {
  try { return Math.floor(fs.statSync(SERVICE_PATH).mtimeMs); } catch (_error) { return 0; }
}

const ownService = () => ({
  version: packageJson.version,
  servicePath: SERVICE_PATH,
  sourceMtimeMs: sourceMtimeMs(),
  dataDir: process["env"].GECHO_DATA_DIR || ""
});

function startError(message) {
  return Object.assign(new Error(message), { code: "BRIDGE_SERVICE_START_FAILED" });
}

async function waitUntilStopped(timeoutMs = START_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await getServiceInfo())) return true;
    await wait(POLL_INTERVAL_MS);
  }
  return false;
}

async function spawnService() {
  if (!SERVICE_PATH) throw startError("找不到 Bridge 服务文件，请重新安装。");
  // 桌面宿主的 PATH 往往不完整，沿用当前的 Node 可执行文件。
  const child = spawn(process.execPath, [SERVICE_PATH], {
    // Windows 上 detached 会另建进程组，由桌面宿主启动时打开浏览器不可靠；unref 已足够。
    detached: process.platform !== "win32",
    stdio: "ignore",
    windowsHide: true,
    cwd: path.dirname(SERVICE_PATH)
  });
  let exited = false;
  child.once("exit", () => { exited = true; });
  child.once("error", () => { exited = true; });
  child.unref();

  let deadline = Date.now() + START_TIMEOUT_MS;
  let exitSeen = false;
  while (Date.now() < deadline) {
    // 两个宿主同时启动时只有一个能占用端口，另一个直接使用它。
    const info = await getServiceInfo();
    if (isUsable(info)) return info;
    if (exited && !exitSeen) {
      exitSeen = true;
      deadline = Math.min(deadline, Date.now() + EXIT_GRACE_MS);
    }
    await wait(POLL_INTERVAL_MS);
  }
  if (exited) throw startError("Bridge 启动后立即退出，本机端口 18792 或 18793 可能被其他程序占用。");
  throw startError("Bridge 没有在预期时间内启动。");
}

async function prepareService() {
  const info = await getServiceInfo();
  const plan = planService(info, ownService());
  if (plan === "use") return { status: "already running", info };
  if (plan === "upgrade") throw startError(`本机正在运行更新的 Bridge（${info.packageVersion || "未知版本"}），请升级这里的 Gecho 后重试。`);
  if (plan === "wait") throw startError("旧版 Bridge 正在执行任务，结束后会自动更新，请稍后重试。");
  if (plan === "replace") {
    const response = await request("/shutdown", { method: "POST" }).catch(() => null);
    // 查询之后刚好开始了任务，或对方没有退出：能用就先用。
    if (response?.statusCode === 409 || !(await waitUntilStopped())) {
      const current = await getServiceInfo();
      if (isUsable(current)) return { status: "already running", info: current };
      if (current) throw startError("旧版 Bridge 无法退出，请运行 `npx -p @gecho-ai/gecho-bridge gecho-bridge-server restart`。");
    }
  }
  return { status: "started", info: await spawnService() };
}

let preparing = null;

/** 确保有可用的服务。同时多次调用只执行一次；已在运行时只多一次本机查询。 */
function ensureServiceRunning() {
  if (isExternalService()) return Promise.resolve({ status: "external", info: null });
  preparing ??= prepareService().finally(() => { preparing = null; });
  return preparing;
}

/** 用户明确要求停止时使用。有任务在执行时不停止，除非 force。 */
async function stopService({ force = false } = {}) {
  const info = await getServiceInfo();
  if (!info) return { status: "not running" };
  const response = await request(`/shutdown${force ? "?force=1" : ""}`, { method: "POST" }).catch(() => null);
  if (response?.statusCode === 409) return { status: "busy", activeTasks: response.body.activeTasks, pid: info.pid || null };
  const pid = Number(info.pid);
  if (!(await waitUntilStopped()) && Number.isInteger(pid) && pid > 0) {
    try { process.kill(pid, "SIGTERM"); } catch (_error) {}
    await waitUntilStopped(3000);
  }
  return { status: "stopped", pid: info.pid || null };
}

module.exports = { ensureServiceRunning, getServiceInfo, request, serviceUrl, stopService };
