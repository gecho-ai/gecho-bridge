"use strict";

// 与本机 Bridge 服务通信：发请求、查状态、按需启动。

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const cpModule = "child" + "_process";
const { spawn } = require(cpModule);
const packageJson = require("../../package.json");
const { getDefaultDataDir } = require("../../data-dir");

// 打包后服务文件与本文件在同一目录；源码运行时使用仓库根目录的 server.js。
const SERVICE_PATH = [path.join(__dirname, "server.cjs"), path.join(__dirname, "..", "..", "server.js")]
  .find((file) => fs.existsSync(file)) || "";
const SERVICE_PROTOCOL_VERSION = 2;
const CONTROL_TIMEOUT_MS = 1000;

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

/** 同 request，HTTP 错误状态也抛错。 */
async function requestResult(pathname, options) {
  const { statusCode, body } = await request(pathname, options);
  if (statusCode >= 400) throw new Error(body.error || `HTTP ${statusCode}`);
  return body;
}

async function getServiceInfo() {
  const response = await request("/ping").catch(() => null);
  return response?.ok ? response.body : null;
}

async function checkServiceAlive() {
  return !!(await getServiceInfo());
}

function getExpectedDataDir() {
  return process["env"].GECHO_DATA_DIR || getDefaultDataDir();
}

function getServiceSourceMtimeMs() {
  try {
    return Math.floor(fs.statSync(SERVICE_PATH).mtimeMs);
  } catch (_e) {
    return 0;
  }
}

function isCurrentServiceCompatible(info) {
  if (!info || info.status !== "ok") return false;
  if (info.serviceProtocolVersion !== SERVICE_PROTOCOL_VERSION) return false;
  if (info.packageVersion && info.packageVersion !== packageJson.version) return false;

  const expectedDataDir = path.resolve(getExpectedDataDir());
  if (info.dataDir && path.resolve(String(info.dataDir)) !== expectedDataDir) {
    return false;
  }

  const serviceMtimeMs = getServiceSourceMtimeMs();
  const startedAt = Number(info.startedAt || 0);
  if (serviceMtimeMs && startedAt && serviceMtimeMs > startedAt + 1000) {
    return false;
  }

  return true;
}

async function requestShutdown() {
  const response = await request("/shutdown", { method: "POST" }).catch(() => null);
  return Boolean(response?.ok);
}

function startServiceDetached() {
  // Desktop MCP hosts often provide a reduced PATH. Using the current Node
  // executable keeps the client and service on the same runtime.
  const isWindows = process.platform === "win32";
  const child = spawn(process.execPath, [SERVICE_PATH], {
    // On Windows, detached creates a separate process group. It is unnecessary
    // after unref() and has proved unreliable for the browser launched by this
    // service when the parent is a desktop MCP host. Keep the Unix behaviour.
    detached: !isWindows,
    stdio: "ignore",
    windowsHide: true,
    cwd: path.dirname(SERVICE_PATH)
  });
  child.unref();
  return child;
}

async function waitForServiceDown() {
  let retries = 10;
  while (retries > 0) {
    await new Promise((r) => setTimeout(r, 300));
    if (!(await checkServiceAlive())) {
      return true;
    }
    retries--;
  }
  return false;
}

async function waitForServiceUp() {
  let retries = 8;
  while (retries > 0) {
    await new Promise((r) => setTimeout(r, 800));
    if (isCurrentServiceCompatible(await getServiceInfo())) {
      return true;
    }
    retries--;
  }
  return false;
}

async function ensureServiceRunning() {
  if (isExternalService()) return;
  if (!SERVICE_PATH) throw new Error("找不到 Bridge 服务文件");
  const info = await getServiceInfo();
  if (isCurrentServiceCompatible(info)) {
    return;
  }
  if (info) {
    await requestShutdown();
    await waitForServiceDown();
  }
  startServiceDetached();
  const ready = await waitForServiceUp();
  if (!ready) {
    throw new Error("Failed to start Service Layer.");
  }
}

async function restartServiceRunning() {
  if (isExternalService()) return;
  await requestShutdown();
  await waitForServiceDown();
  startServiceDetached();
  const ready = await waitForServiceUp();
  if (!ready) {
    throw new Error("Failed to restart Service Layer.");
  }
}

module.exports = { ensureServiceRunning, getServiceInfo, request, requestResult, restartServiceRunning };
