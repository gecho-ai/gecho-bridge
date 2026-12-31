#!/usr/bin/env node

/**
 * Service 层 (Service Layer)
 * 职责: 
 * 1. 维持与 Chrome 扩展的 WebSocket 连接 (端口 18792)。
 * 2. 暴露 HTTP API (端口 18793) 供 Client 层调用。
 * 3. 负责数据的抓取、清洗和本地持久化。
 */

const { WebSocketServer } = require("ws");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const packageJson = require("./package.json");
const { getDefaultDataDir } = require("./data-dir");
const {
  createActionResultEnvelope,
  getActionResultMetadata,
  isHardActionResultFailure,
  normalizeActionResult
} = require("./action-result");
const { getCommerceHomeUrl } = require("./commerce-tools");
const { buildResultFileName } = require("./result-file-name");
const { saveResultHistory } = require("./result-history");
const { resolveResultTarget } = require("./result-target");
const { extensionOrigins, isExtensionRequest, rejectHttpRequest, requestOrigin } = require("./local-access");
const { readDevExtensions } = require("./dev-extensions");
const { getCommunityHomeUrl } = require("./community-tools");
const { getWebsiteHomeUrl } = require("./website-tools");
const { getDiscoveryHomeUrl } = require("./discovery-tools");
const { toUserAction, findUserAction } = require("./user-action");
const { createAttemptTimer } = require("./attempt-timer");
const { createEventLog } = require("./event-log");
const { runBatch, batchMeta, toBatchItemResult } = require("./batch-collect");
const { JOB_COLLECT_LIMIT_MS, RESULT_GRACE_MS } = require("./collect-limits");
const { ScheduledTaskStore, getPublicScheduledTask } = require("./scheduled-task-store");
const { ScheduledTaskScheduler } = require("./scheduled-task-scheduler");

const WS_PORT = Number(process["env"].GECHO_WS_PORT || 18792);
const HTTP_PORT = Number(process["env"].GECHO_HTTP_PORT || 18793);
const ONBOARDING_PATH = "/onboarding";
const { SERVICE_PROTOCOL_VERSION } = require("./src/service/compatibility");
const SERVICE_STARTED_AT = Date.now();
const DEFAULT_DATA_DIR = getDefaultDataDir();
const JOBS_DIR = process["env"].GECHO_DATA_DIR || DEFAULT_DATA_DIR;
const JOBS_STORE_PATH = path.join(JOBS_DIR, ".async_jobs.json");
const JOB_DETAILS_DIR = path.join(JOBS_DIR, "jobs");
const REQUEST_INDEX_PATH = path.join(JOBS_DIR, ".async_request_index.json");
const SCHEDULED_TASKS_STORE_PATH = path.join(JOBS_DIR, ".scheduled_tasks.json");
const BROWSER_CONNECTION_PATH = path.join(JOBS_DIR, ".browser_connection.json");
const ONBOARDING_STATE_PATH = path.join(JOBS_DIR, ".extension_onboarding.json");
const GECHO_EXTENSION_ID = "pjkaeenpekolahdbccjfenjcmanemlbj";
/** 每次连接时读取，登记开发版后不用重启。 */
const allowedExtensionOrigins = () => extensionOrigins([GECHO_EXTENSION_ID, ...readDevExtensions(JOBS_DIR)]);
/** 最近一个因来源不符被拒的扩展，用来提示开发版的配置方法。 */
let rejectedExtensionOrigin = "";
const CHROME_EXTENSION_STORE_URL = `https://chromewebstore.google.com/detail/gecho/${GECHO_EXTENSION_ID}`;
// Gecho is currently distributed through Chrome Web Store. Edge can install
// this listing after the user confirms Edge's one-time "allow other stores"
// prompt, so do not send users to an unrelated Edge Add-ons search page.
const EDGE_EXTENSION_STORE_URL = CHROME_EXTENSION_STORE_URL;
const GECHO_WEBSITE_URL = String(process["env"].GECHO_WEBSITE_URL || "https://gecho.ai/").trim();
const GECHO_ABOUT_URL = String(process["env"].GECHO_ABOUT_URL || "https://www.gecho.ai/about/").trim();
const GECHO_TUTORIAL_URL = String(process["env"].GECHO_TUTORIAL_URL || "").trim();
const GECHO_LOGO_SVG = `<svg width="78" height="22" viewBox="0 0 78 22" fill="none" xmlns="http://www.w3.org/2000/svg">
<g clip-path="url(#clip0_2197_16064)">
<path fill-rule="evenodd" clip-rule="evenodd" d="M0.759766 8.17694C0.759766 7.79789 1.07426 7.49063 1.46221 7.49063H2.58613C4.91383 7.49063 6.8008 5.64694 6.8008 3.37263V2.20586C6.8008 1.82681 7.1153 1.51953 7.50325 1.51953H11.7179C12.1059 1.51953 12.4204 1.82681 12.4204 2.20586V3.37263C12.4204 8.67935 8.01743 12.9813 2.58613 12.9813H1.46221C1.07426 12.9813 0.759766 12.674 0.759766 12.2949V8.17694Z" fill="url(#paint0_linear_2197_16064)"/>
<path fill-rule="evenodd" clip-rule="evenodd" d="M18.8127 12.4333C18.8127 12.8123 18.4982 13.1196 18.1102 13.1196H16.7053C14.3776 13.1196 12.4907 14.9633 12.4907 17.2376V18.4043C12.4907 18.7834 12.1762 19.0907 11.7882 19.0907H7.57352C7.18557 19.0907 6.87109 18.7834 6.87109 18.4043V17.2376C6.87109 11.9308 11.274 7.62891 16.7053 7.62891H18.1102C18.4982 7.62891 18.8127 7.93619 18.8127 8.31526V12.4333Z" fill="url(#paint1_linear_2197_16064)"/>
<path d="M76.4064 11.8507C76.4064 12.7868 76.224 13.6014 75.8593 14.2943C75.4946 14.9751 74.9779 15.504 74.3092 15.8809C73.6406 16.2577 72.8503 16.4462 71.9385 16.4462C71.0389 16.4462 70.2487 16.2638 69.5679 15.8991C68.8992 15.5222 68.3825 14.9873 68.0178 14.2943C67.6531 13.6011 67.4707 12.7868 67.4707 11.8507C67.4707 10.9024 67.6531 10.0879 68.0178 9.40706C68.3947 8.72624 68.9174 8.20348 69.5861 7.83876C70.2669 7.46188 71.0511 7.27344 71.9385 7.27344C72.8382 7.27344 73.6229 7.46188 74.291 7.83876C74.9596 8.21563 75.4763 8.74448 75.8411 9.42529C76.2179 10.1061 76.4064 10.9146 76.4064 11.8507ZM71.9385 9.09704C71.2942 9.09704 70.7775 9.34019 70.3885 9.82649C70.0116 10.3128 69.8232 10.9875 69.8232 11.8507C69.8232 12.726 70.0055 13.4068 70.3702 13.8931C70.7471 14.3673 71.2699 14.6043 71.9385 14.6043C72.6072 14.6043 73.1239 14.3612 73.4886 13.8749C73.8655 13.3886 74.0539 12.7139 74.0539 11.8507C74.0539 10.9875 73.8655 10.3128 73.4886 9.82649C73.1117 9.34019 72.595 9.09704 71.9385 9.09704Z" fill="#161722"/>
<path d="M65.5668 12.4875H63.2509V10.828C63.2509 10.2202 63.0867 9.78251 62.7585 9.51504C62.4424 9.23542 62.0351 9.09561 61.5367 9.09561C61.1112 9.09561 60.7282 9.17464 60.3878 9.33268C60.0474 9.49073 59.7556 9.67309 59.5125 9.87977L59.3848 8.01969C59.6766 7.83733 60.0352 7.66712 60.4607 7.50908C60.8983 7.35103 61.3908 7.27201 61.9379 7.27201C63.032 7.27201 63.9074 7.55771 64.5639 8.1291C65.2325 8.7005 65.5668 9.56367 65.5668 10.7186V12.4875ZM57.543 11.3569H59.8589V16.153C59.7617 16.1773 59.6158 16.2077 59.4213 16.2442C59.2389 16.2806 59.0322 16.2989 58.8013 16.2989C58.3757 16.2989 58.0594 16.2198 57.853 16.0618C57.6463 15.9037 57.543 15.6241 57.543 15.2229V11.3569ZM63.2509 11.3569L65.5668 11.3751V16.153C65.4696 16.1773 65.3237 16.2077 65.1292 16.2442C64.9468 16.2806 64.7466 16.2989 64.5274 16.2989C64.0897 16.2989 63.7674 16.2198 63.5609 16.0618C63.3542 15.9037 63.2509 15.6241 63.2509 15.2229V11.3569ZM59.8589 12.5422H57.543V4.31776C57.6402 4.28129 57.7861 4.2509 57.9806 4.22658C58.1752 4.19011 58.3818 4.17188 58.6007 4.17188C59.0383 4.17188 59.3547 4.2509 59.5489 4.40894C59.7556 4.55483 59.8589 4.83445 59.8589 5.2478V12.5422Z" fill="#161722"/>
<path d="M53.1412 9.11528C52.4239 9.11528 51.816 9.35235 51.3176 9.82649C50.8313 10.3006 50.5881 10.9814 50.5881 11.8689C50.5881 12.7564 50.8252 13.4312 51.2993 13.8931C51.7735 14.355 52.3874 14.5861 53.1412 14.5861C53.5667 14.5861 53.9375 14.5314 54.2536 14.422C54.5697 14.3004 54.8432 14.1728 55.0742 14.039C55.2566 14.1606 55.3964 14.3004 55.4936 14.4584C55.5909 14.6043 55.6395 14.7867 55.6395 15.0055C55.6395 15.4189 55.3903 15.7593 54.8918 16.0268C54.4055 16.2942 53.7551 16.4279 52.9406 16.4279C52.0166 16.4279 51.196 16.2577 50.4787 15.9173C49.7736 15.5769 49.2265 15.072 48.8375 14.4037C48.4484 13.7229 48.2539 12.878 48.2539 11.8689C48.2539 10.8477 48.4606 9.99669 48.8739 9.31588C49.2994 8.63506 49.8648 8.12445 50.5699 7.78405C51.275 7.44364 52.0409 7.27344 52.8676 7.27344C53.6822 7.27344 54.3326 7.41933 54.8189 7.7111C55.3052 7.99072 55.5483 8.33721 55.5483 8.75056C55.5483 8.94508 55.4997 9.12136 55.4024 9.27941C55.3052 9.42529 55.1836 9.55295 55.0377 9.66236C54.8067 9.52863 54.5332 9.40706 54.2171 9.29764C53.9132 9.17607 53.5545 9.11528 53.1412 9.11528Z" fill="#161722"/>
<path d="M39.955 13.0178L39.8456 11.3948L44.6964 10.6836C44.6599 10.2338 44.4836 9.84472 44.1675 9.51647C43.8514 9.17607 43.4016 9.00587 42.818 9.00587C42.198 9.00587 41.6874 9.21862 41.2862 9.64413C40.885 10.0696 40.6787 10.6775 40.6662 11.4677L40.7209 12.4525C40.8182 13.2062 41.1099 13.7655 41.5962 14.1302C42.0947 14.4828 42.7147 14.659 43.4563 14.659C43.9669 14.659 44.4411 14.5861 44.8787 14.4402C45.3164 14.2822 45.6629 14.118 45.9182 13.9478C46.0883 14.0451 46.2282 14.1788 46.3376 14.349C46.447 14.5192 46.5017 14.7016 46.5017 14.8961C46.5017 15.2122 46.3619 15.4918 46.0823 15.735C45.8027 15.966 45.4197 16.1422 44.9334 16.2638C44.4593 16.3854 43.9183 16.4462 43.3104 16.4462C42.3621 16.4462 41.5233 16.2699 40.7938 15.9173C40.0766 15.5648 39.5112 15.042 39.0979 14.349C38.6967 13.6439 38.4961 12.7807 38.4961 11.7595C38.4961 11.0058 38.6116 10.3493 38.8426 9.79001C39.0736 9.21862 39.3897 8.75056 39.7909 8.38584C40.192 8.00896 40.6479 7.72934 41.1586 7.54698C41.6813 7.36462 42.2345 7.27344 42.818 7.27344C43.6204 7.27344 44.3256 7.43756 44.9334 7.76581C45.5413 8.0819 46.0154 8.52565 46.3558 9.09704C46.6962 9.66844 46.8664 10.3249 46.8664 11.0665C46.8664 11.4069 46.7753 11.6623 46.5929 11.8325C46.4227 12.0027 46.1796 12.1121 45.8635 12.1607L39.955 13.0178Z" fill="#161722"/>
<path d="M36.6483 10.79V14.6378C36.6483 14.9418 36.5815 15.1788 36.4477 15.349C36.314 15.5071 36.1134 15.6591 35.8459 15.8049C35.5177 15.9873 35.0557 16.1393 34.46 16.2608C33.8643 16.3946 33.2686 16.4614 32.6729 16.4614C31.5301 16.4614 30.4967 16.2608 29.5727 15.8597C28.6609 15.4463 27.9436 14.8141 27.4209 13.9631C26.8981 13.0999 26.6367 11.9997 26.6367 10.6624C26.6367 9.37369 26.9042 8.29776 27.4391 7.43459C27.974 6.55926 28.6913 5.90276 29.591 5.46509C30.4906 5.02743 31.4875 4.80859 32.5817 4.80859C33.3111 4.80859 33.9494 4.88762 34.4965 5.04566C35.0435 5.19155 35.463 5.39823 35.7548 5.66569C36.0587 5.92099 36.2107 6.20669 36.2107 6.52278C36.2107 6.76593 36.1438 6.97869 36.0101 7.16105C35.8885 7.34341 35.7365 7.48322 35.5542 7.58048C35.2381 7.38596 34.849 7.19752 34.387 7.01516C33.9372 6.8328 33.3901 6.74162 32.7458 6.74162C32.0407 6.74162 31.4085 6.89358 30.8493 7.19752C30.3022 7.50145 29.8706 7.9452 29.5545 8.52875C29.2384 9.11231 29.0804 9.81744 29.0804 10.6441C29.0804 11.5316 29.2384 12.2611 29.5545 12.8325C29.8706 13.4039 30.3022 13.8294 30.8493 14.109C31.3963 14.3886 32.0164 14.5284 32.7093 14.5284C33.0619 14.5284 33.3841 14.498 33.6758 14.4372C33.9676 14.3643 34.1925 14.2914 34.3506 14.2184V11.7018H32.0164C31.9556 11.5924 31.9009 11.4587 31.8522 11.3006C31.8036 11.1426 31.7793 10.9663 31.7793 10.7718C31.7793 10.4557 31.8522 10.2186 31.9981 10.0606C32.1562 9.90254 32.3568 9.82351 32.5999 9.82351H35.6636C35.9675 9.82351 36.2046 9.90861 36.3748 10.0788C36.5571 10.249 36.6483 10.4861 36.6483 10.79Z" fill="#161722"/>
</g>
<defs>
<linearGradient id="paint0_linear_2197_16064" x1="6.59008" y1="1.51953" x2="6.59008" y2="12.9813" gradientUnits="userSpaceOnUse"><stop stop-color="#90E4F8"/><stop offset="1" stop-color="#4BE9FF"/></linearGradient>
<linearGradient id="paint1_linear_2197_16064" x1="8.41648" y1="19.0907" x2="17.4951" y2="7.42357" gradientUnits="userSpaceOnUse"><stop stop-color="#598EFF"/><stop offset="1" stop-color="#8E59FF"/></linearGradient>
<clipPath id="clip0_2197_16064"><rect width="77.5033" height="21.2754" fill="white"/></clipPath>
</defs></svg>`;
const GECHO_LOGO_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(GECHO_LOGO_SVG).toString("base64")}`;
const JOB_TTL_MS = Number(process["env"].GECHO_JOB_TTL_MS || 3 * 24 * 60 * 60 * 1000); // 默认 3 天
const MAX_PERSISTED_JOBS = Number(process["env"].GECHO_MAX_PERSISTED_JOBS || 2000);
const CLEANUP_INTERVAL_MS = Number(process["env"].GECHO_CLEANUP_INTERVAL_MS || 10 * 60 * 1000);
const EXTENSION_CONNECT_TIMEOUT_MS = Math.max(1000, Number(process["env"].GECHO_EXTENSION_CONNECT_TIMEOUT_MS || 30000));
const EXTENSION_RECONNECT_PROBE_TIMEOUT_MS = Math.max(1000, Number(process["env"].GECHO_EXTENSION_RECONNECT_PROBE_TIMEOUT_MS || 10000));
const EXTENSION_ONBOARDING_TIMEOUT_MS = Math.max(5000, Number(process["env"].GECHO_EXTENSION_ONBOARDING_TIMEOUT_MS || 120000));
const EXTENSION_CONNECT_POLL_MS = 500;
const EXTENSION_READY_GRACE_MS = Math.max(0, Number(process["env"].GECHO_EXTENSION_READY_GRACE_MS || 1500));
const SCHEDULED_MAX_RUNS_PER_TASK = Math.max(10, Number(process["env"].GECHO_SCHEDULED_MAX_RUNS_PER_TASK || 100));
const SCHEDULED_MISFIRE_GRACE_MS = Math.max(0, Number(process["env"].GECHO_SCHEDULED_MISFIRE_GRACE_MS || 30000));
const SCHEDULED_TRIGGER_TIMEOUT_MS = Math.max(1000, Number(process["env"].GECHO_SCHEDULED_TRIGGER_TIMEOUT_MS || 30000));
const AUTO_LAUNCH_BROWSER = process["env"].GECHO_AUTO_LAUNCH_BROWSER !== "0";
const AUTO_OPEN_ONBOARDING_ON_FIRST_START = process["env"].GECHO_AUTO_OPEN_ONBOARDING_ON_FIRST_START !== "0";
const AUTO_CLOSE_LAUNCHED_BROWSER = process["env"].GECHO_AUTO_CLOSE_LAUNCHED_BROWSER !== "0";
const AUTO_LAUNCH_BROWSER_DRY_RUN = process["env"].GECHO_AUTO_LAUNCH_BROWSER_DRY_RUN === "1";
const AUTO_LAUNCH_BROWSER_COOLDOWN_MS = Math.max(0, Number(process["env"].GECHO_AUTO_LAUNCH_BROWSER_COOLDOWN_MS || 10000));

let extensionSocket = null;
let wss = null;
const extensionConnections = new Map();
let extensionConnectionCounter = 1;
let lastExtensionConnectedAt = 0;
let lastBrowserConnection = null;
let browserLaunchPromise = null;
let lastBrowserLaunchAt = 0;
let lastStoreOpenAt = 0;
let lastOnboardingPageOpenAt = 0;
let firstStartOnboardingOpenedAt = 0;
let onboardingRuntime = { stage: "idle", updatedAt: Date.now() };
/** 正在执行的同步采集；后台任务从 asyncJobs 统计。 */
const activeCollections = new Set();
// 只查状态，不打开页面，随时可以中断。
const STATUS_ACTIONS = new Set(["get_auth_state", "get_collect_stats"]);
const bridgeOwnedBrowserSessions = new Map();
let bridgeBrowserSessionCounter = 1;
const pendingRequests = new Map();
let requestIdCounter = 1;
let shuttingDown = false;
let lastDispatchedRequestId = "";
let scheduledTaskStore = null;
let scheduledTaskScheduler = null;
const BRIDGE_TRACE_LIMIT = 100;
const bridgeTrace = [];
const writeEventLog = createEventLog(path.join(JOBS_DIR, "bridge_events.jsonl"));

function traceBridgeEvent(event, details = {}) {
  const entry = { at: Date.now(), event, ...details };
  bridgeTrace.push(entry);
  void writeEventLog(entry);
  if (bridgeTrace.length > BRIDGE_TRACE_LIMIT) bridgeTrace.shift();
}

function updateOnboardingRuntime(update) {
  onboardingRuntime = { ...onboardingRuntime, ...update, updatedAt: Date.now() };
  traceBridgeEvent("onboarding_state_changed", { stage: onboardingRuntime.stage, browser: onboardingRuntime.browser || "" });
}

// --- 异步任务管理 ---
const asyncJobs = new Map();
const requestIndex = new Map();
const ASYNC_ATTEMPT_TIMEOUT_MS = 360000; // 单次尝试 6 分钟
const SYNC_ATTEMPT_TIMEOUT_MS = 600000;
const STATS_TIMEOUT_MS = 5000;
let persistJobsTimer = null;
let persistRequestIndexTimer = null;
let cleanupTimer = null;
let writeQueue = Promise.resolve();

function ensureJobsDirReady() {
  if (!fs.existsSync(JOBS_DIR)) {
    fs.mkdirSync(JOBS_DIR, { recursive: true });
  }
}

function ensureJobDetailsDirReady() {
  ensureJobsDirReady();
  if (!fs.existsSync(JOB_DETAILS_DIR)) {
    fs.mkdirSync(JOB_DETAILS_DIR, { recursive: true });
  }
}

function getJobDetailPath(jobId) {
  return path.join(JOB_DETAILS_DIR, `${jobId}.json`);
}

function writeFileAtomic(targetPath, content) {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, "utf8");
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch (e) {
    // Windows 上 rename 覆盖已存在文件可能失败，降级为先删后改名
    if (e && (e.code === "EEXIST" || e.code === "EPERM")) {
      try { fs.unlinkSync(targetPath); } catch (_ignore) {}
      fs.renameSync(tmpPath, targetPath);
    } else {
      try { fs.unlinkSync(tmpPath); } catch (_ignore) {}
      throw e;
    }
  }
}

function enqueueWrite(task, label = "write_task") {
  writeQueue = writeQueue
    .then(async () => {
      await task();
    })
    .catch((e) => {
      console.error(`Write queue task failed [${label}]:`, e.message);
    });
  return writeQueue;
}

async function writeFileAtomicAsync(targetPath, content) {
  const fsp = fs.promises;
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmpPath, content, "utf8");
  try {
    await fsp.rename(tmpPath, targetPath);
  } catch (e) {
    if (e && (e.code === "EEXIST" || e.code === "EPERM")) {
      try { await fsp.unlink(targetPath); } catch (_ignore) {}
      await fsp.rename(tmpPath, targetPath);
    } else {
      try { await fsp.unlink(tmpPath); } catch (_ignore) {}
      throw e;
    }
  }
}

function getOpenExtensionConnection(preferredBrowser = "") {
  const normalizedBrowser = normalizeBrowserName(preferredBrowser);
  const candidates = Array.from(extensionConnections.values())
    .filter((connection) => connection.socket.readyState === 1)
    .filter((connection) => !normalizedBrowser || connection.browser === normalizedBrowser)
    .sort((a, b) => b.connectedAt - a.connectedAt);
  return candidates[0] || null;
}

function getOpenExtensionSocket(preferredBrowser = "") {
  const connection = getOpenExtensionConnection(preferredBrowser);
  extensionSocket = connection?.socket || null;
  return extensionSocket;
}

function isExtensionConnected(preferredBrowser = "") {
  return !!getOpenExtensionSocket(preferredBrowser);
}

function normalizeBrowserName(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "edge" || normalized === "microsoft-edge" || normalized === "msedge") return "edge";
  if (normalized === "chrome" || normalized === "google-chrome") return "chrome";
  return "";
}

function detectBrowserFromUserAgent(userAgent) {
  const value = String(userAgent || "");
  if (/\bEdg\//i.test(value)) return "edge";
  if (/\bChrome\//i.test(value) && !/\b(?:OPR|Edg)\//i.test(value)) return "chrome";
  return "";
}

function loadLastBrowserConnection() {
  try {
    if (!fs.existsSync(BROWSER_CONNECTION_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(BROWSER_CONNECTION_PATH, "utf8") || "{}");
    const browser = normalizeBrowserName(parsed?.browser);
    if (!browser) return null;
    return {
      browser,
      detectedAt: Number(parsed.detectedAt || 0) || 0,
      profileId: normalizeProfileId(parsed.profileId),
      profileDisplayName: String(parsed.profileDisplayName || "").slice(0, 120),
      installationId: String(parsed.installationId || "").slice(0, 160),
      extensionVersion: String(parsed.extensionVersion || "").slice(0, 80)
    };
  } catch (e) {
    console.warn(`Failed to load last browser connection: ${e.message}`);
    return null;
  }
}

function normalizeProfileId(value) {
  const profileId = String(value || "").trim();
  return /^(Default|Profile [0-9]+)$/.test(profileId) ? profileId : "";
}

function persistLastBrowserConnection(browser, details = {}) {
  const normalized = normalizeBrowserName(browser);
  if (!normalized) return;
  lastBrowserConnection = {
    ...(lastBrowserConnection || {}),
    browser: normalized,
    detectedAt: Date.now(),
    profileId: normalizeProfileId(details.profileId) || lastBrowserConnection?.profileId || "",
    profileDisplayName: String(details.profileDisplayName || lastBrowserConnection?.profileDisplayName || "").slice(0, 120),
    installationId: String(details.installationId || lastBrowserConnection?.installationId || "").slice(0, 160),
    extensionVersion: String(details.extensionVersion || lastBrowserConnection?.extensionVersion || "").slice(0, 80)
  };
  try {
    ensureJobsDirReady();
    writeFileAtomic(BROWSER_CONNECTION_PATH, JSON.stringify(lastBrowserConnection));
  } catch (e) {
    console.warn(`Failed to persist last browser connection: ${e.message}`);
  }
}

function loadOnboardingState() {
  try {
    if (!fs.existsSync(ONBOARDING_STATE_PATH)) return {};
    return JSON.parse(fs.readFileSync(ONBOARDING_STATE_PATH, "utf8") || "{}");
  } catch (_e) {
    return {};
  }
}

function persistOnboardingState(update) {
  try {
    ensureJobsDirReady();
    const state = { ...loadOnboardingState(), ...update };
    writeFileAtomic(ONBOARDING_STATE_PATH, JSON.stringify(state));
    return state;
  } catch (e) {
    console.warn(`Failed to persist onboarding state: ${e.message}`);
    return null;
  }
}

function getExtensionStoreUrl(browser) {
  return normalizeBrowserName(browser) === "edge"
    ? EDGE_EXTENSION_STORE_URL
    : CHROME_EXTENSION_STORE_URL;
}

function openExternalUrl(url, browser = "") {
  if (process.platform === "darwin") {
    const appName = normalizeBrowserName(browser) === "edge" ? "Microsoft Edge" : "Google Chrome";
    // 指定浏览器应用打开 URL，避免系统把商店页交给另一个默认浏览器或放到后台。
    return spawn("open", ["-a", appName, url], { detached: true, stdio: "ignore" });
  }
  if (process.platform === "win32") {
    const normalized = normalizeBrowserName(browser);
    const executable = normalized === "edge" ? "msedge.exe" : "chrome.exe";
    const browserPath = getWindowsBrowserExecutable(normalized);
    if (browserPath) return spawn(browserPath, [url], { detached: true, windowsHide: true, stdio: "ignore" });
    return spawn("cmd.exe", ["/d", "/s", "/c", "start", "", executable, url], { detached: true, windowsHide: true, stdio: "ignore" });
  }
  const normalized = normalizeBrowserName(browser);
  const executable = normalized === "edge" ? "microsoft-edge" : "google-chrome";
  return spawn(findFirstCommand([executable]) || "xdg-open", [url], { detached: true, stdio: "ignore" });
}

function getOnboardingUrl() {
  return `http://127.0.0.1:${HTTP_PORT}${ONBOARDING_PATH}`;
}

function openOnboardingPage(browser) {
  if (!normalizeBrowserName(browser)) return { opened: false, reason: "browser_unknown" };
  if (Date.now() - lastOnboardingPageOpenAt < 3000) return { opened: false, reason: "cooldown" };
  try {
    const child = openExternalUrl(getOnboardingUrl(), browser);
    child.unref();
    lastOnboardingPageOpenAt = Date.now();
    traceBridgeEvent("onboarding_page_opened", { browser });
    return { opened: true, url: getOnboardingUrl() };
  } catch (e) {
    return { opened: false, reason: e.message };
  }
}

function maybeOpenOnboardingOnFirstStart() {
  if (!AUTO_OPEN_ONBOARDING_ON_FIRST_START || !AUTO_LAUNCH_BROWSER) {
    return { opened: false, reason: "disabled" };
  }

  const state = loadOnboardingState();
  // completedAt 兼容旧版本：已经完成过一次扩展连接的用户，不再被首次引导打扰。
  if (state.onboardingAutoOpenedAt || state.completedAt) {
    return { opened: false, reason: "already_opened" };
  }

  const browser = getBrowserToLaunch();
  if (!browser) return { opened: false, reason: "browser_unknown" };

  const result = AUTO_LAUNCH_BROWSER_DRY_RUN
    ? { opened: true, url: getOnboardingUrl(), dryRun: true }
    : openOnboardingPage(browser);
  if (!result.opened) return result;

  const openedAt = Date.now();
  firstStartOnboardingOpenedAt = openedAt;
  persistOnboardingState({
    onboardingAutoOpenedAt: openedAt,
    onboardingAutoOpenedBrowser: browser,
    onboardingAutoOpenedUrl: getOnboardingUrl()
  });
  updateOnboardingRuntime({
    stage: isExtensionConnected(browser) ? "ready" : "idle",
    browser,
    onboardingAutoOpenedAt: openedAt
  });
  traceBridgeEvent("onboarding_auto_opened_on_first_start", {
    browser,
    url: getOnboardingUrl(),
    dryRun: !!result.dryRun
  });
  return { ...result, browser };
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char]));
}

function renderOnboardingPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gecho · 浏览器准备中心</title><style>
:root{--ink:#171820;--muted:#747887;--line:#e6e7ed;--soft:#f7f8fb;--green:#19a86b;--cyan:#36d9ed;--violet:#7959f6}*{box-sizing:border-box}body{margin:0;background:radial-gradient(720px 420px at 76% -5%,#e8e5ff 0,rgba(232,229,255,0) 72%),#fff;color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif}.page{max-width:1120px;margin:0 auto;padding:28px 30px 64px}.nav{display:flex;align-items:center;justify-content:space-between;margin-bottom:64px}.brand{display:flex;align-items:center;gap:10px;font-size:18px;font-weight:760;letter-spacing:-.3px}.mark{position:relative;width:30px;height:30px;transform:rotate(-8deg)}.mark i{position:absolute;display:block;width:18px;height:12px;border-radius:4px 10px 4px 10px;background:linear-gradient(135deg,#45e5f7,#1588ee);box-shadow:0 3px 8px #33d9f866}.mark i:first-child{left:1px;top:5px;transform:rotate(-21deg)}.mark i:last-child{right:0;bottom:3px;transform:rotate(78deg);background:linear-gradient(135deg,#a25af7,#2e54ed)}.badge{display:flex;align-items:center;gap:7px;padding:8px 11px;border:1px solid var(--line);border-radius:999px;background:#ffffffb8;color:#565a67;font-size:12px}.pulse{width:7px;height:7px;border-radius:50%;background:#1f2028;box-shadow:0 0 0 0 rgba(31,32,40,.25);animation:pulse 1.8s infinite}@keyframes pulse{70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}.hero{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(310px,.88fr);gap:42px;align-items:center}.eyebrow{color:#6c55e7;font-size:13px;font-weight:750;letter-spacing:.08em}.hero h1{max-width:630px;margin:16px 0 18px;font-size:50px;line-height:1.12;letter-spacing:-2.4px}.hero h1 em{font-style:normal;background:linear-gradient(105deg,#1b9de8,#7655f1);background-clip:text;-webkit-background-clip:text;color:transparent}.hero-copy{max-width:570px;margin:0;color:var(--muted);font-size:18px;line-height:1.75}.hero-actions{display:flex;align-items:center;gap:18px;margin-top:30px}.button{display:inline-flex;justify-content:center;align-items:center;min-height:48px;padding:0 20px;border:1px solid transparent;border-radius:12px;font:700 15px inherit;text-decoration:none;cursor:pointer;transition:transform .18s,box-shadow .18s}.button:hover{transform:translateY(-1px)}.button.primary{background:#1b1c23;color:#fff;box-shadow:0 10px 24px #25263126}.button.primary:hover{box-shadow:0 14px 28px #25263135}.button.ghost{padding:0;border:0;background:transparent;color:#555966}.button:disabled{opacity:.55;cursor:default;transform:none}.task-card{position:relative;overflow:hidden;padding:26px;border:1px solid var(--line);border-radius:22px;background:#ffffffde;box-shadow:0 20px 55px #26263a0e}.task-card:after{content:"";position:absolute;width:180px;height:180px;right:-95px;top:-96px;border-radius:50%;background:linear-gradient(135deg,#c9f4fa,#d9d0ff);filter:blur(1px)}.card-kicker{position:relative;z-index:1;color:#6f7380;font-size:13px;font-weight:700}.task-name{position:relative;z-index:1;margin:12px 0 20px;font-size:22px;font-weight:760;letter-spacing:-.6px}.task-rule{height:1px;background:var(--line);margin:0 -2px 19px}.live-status{display:flex;align-items:flex-start;gap:10px}.live-dot{width:9px;height:9px;margin-top:6px;border-radius:50%;background:#1d1e24;flex:0 0 auto}.live-copy strong{display:block;font-size:14px;margin-bottom:4px}.live-copy span{display:block;color:var(--muted);font-size:13px;line-height:1.55}.task-note{position:relative;z-index:1;margin:22px 0 0;padding:12px 13px;border-radius:10px;background:var(--soft);color:#696d7a;font-size:13px;line-height:1.55}.section{margin-top:76px}.section-title{margin:0 0 8px;font-size:25px;letter-spacing:-.8px}.section-lead{margin:0;color:var(--muted);font-size:15px;line-height:1.65}.progress{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:25px}.progress-card{position:relative;min-height:155px;padding:20px;border:1px solid var(--line);border-radius:17px;background:#fff}.progress-card:before{content:"";position:absolute;top:0;left:20px;right:20px;height:2px;border-radius:99px;background:#e7e8ed}.progress-card.active:before{background:linear-gradient(90deg,var(--cyan),var(--violet))}.progress-card.done:before{background:var(--green)}.step-top{display:flex;align-items:center;justify-content:space-between;color:#838793;font-size:12px;font-weight:700}.step-icon{display:grid;place-items:center;width:25px;height:25px;border-radius:50%;background:#eff0f4;color:#737784;font-size:13px}.active .step-icon{background:#e7e4ff;color:#644be7}.done .step-icon{background:#def5e9;color:#168652}.step-title{margin:17px 0 6px;font-size:16px;font-weight:740}.step-copy{color:var(--muted);font-size:13px;line-height:1.55}.benefits{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:25px}.benefit{padding:21px;border-radius:17px;background:var(--soft);border:1px solid #eff0f3}.benefit-num{color:#785bee;font-size:12px;font-weight:800;letter-spacing:.08em}.benefit h3{margin:14px 0 8px;font-size:16px}.benefit p{margin:0;color:var(--muted);font-size:13px;line-height:1.6}.support{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-top:50px;padding:22px 24px;border:1px solid var(--line);border-radius:17px;background:#fff}.support strong{display:block;font-size:15px;margin-bottom:5px}.support span{color:var(--muted);font-size:13px;line-height:1.5}.support-links{display:flex;align-items:center;gap:17px;flex:0 0 auto}.text-link{border:0;padding:0;background:none;color:#4b4f5b;font:650 13px inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer}.privacy-strip{display:flex;align-items:flex-start;gap:14px;margin-top:18px;padding:20px 24px;border:1px solid #dfe4f3;border-radius:17px;background:linear-gradient(110deg,#f7f9ff,#fbfaff)}.privacy-icon{display:grid;place-items:center;width:28px;height:28px;flex:0 0 auto;border-radius:50%;background:#e4f7ef;color:#168652;font-size:15px;font-weight:800}.privacy-strip strong{display:block;margin-bottom:5px;font-size:15px}.privacy-strip span{color:var(--muted);font-size:13px;line-height:1.6}.site-footer{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-top:24px;padding:24px 2px 0;border-top:1px solid var(--line);color:#7a7e8b}.footer-brand,.footer-links{display:flex;align-items:center;gap:14px}.footer-brand strong{color:#252631;font-size:15px}.footer-brand small{font-size:12px}.footer-links{gap:19px;font-size:12px}.footer-links .text-link{color:#6c7080;font-size:12px;text-decoration:none}.feedback{min-height:20px;margin:15px 0 0;color:#666b77;font-size:13px;text-align:left}@media(max-width:780px){.page{padding:22px 20px 48px}.nav{margin-bottom:46px}.hero{grid-template-columns:1fr;gap:30px}.hero h1{font-size:42px}.progress,.benefits{grid-template-columns:1fr}.section{margin-top:55px}.support{align-items:flex-start;flex-direction:column}.site-footer{align-items:flex-start;flex-direction:column;gap:16px}.hero-actions{align-items:flex-start;flex-direction:column;gap:13px}}@media(max-width:430px){.badge{display:none}.hero h1{font-size:36px;letter-spacing:-1.6px}.hero-copy{font-size:16px}.button.primary{width:100%}}</style></head>
<body><main class="page"><nav class="nav"><div class="brand"><span class="mark"><i></i><i></i></span><span>Gecho</span></div><div class="badge"><i class="pulse" id="pulse"></i><span id="nav-status">浏览器准备中</span></div></nav><section class="hero"><div><div class="eyebrow">首次使用 · 浏览器连接</div><h1 id="title">让 AI 在你的<em>真实浏览器</em>中完成任务</h1><p class="hero-copy" id="lead">安装 Gecho 扩展后，AI 将在你已登录的浏览器环境中完成检索、采集与分析。当前任务会自动继续，无需回到 Trae 再次执行。</p><div class="hero-actions"><a class="button primary" id="store" target="_blank" rel="noopener">安装 Gecho 扩展</a><button class="button ghost" id="recheck" type="button">重新检测连接</button></div><p class="feedback" id="feedback" aria-live="polite"></p></div><aside class="task-card"><div class="card-kicker">当前正在准备</div><div class="task-name" id="task-name">浏览器自动化任务</div><div class="task-rule"></div><div class="live-status"><i class="live-dot" id="live-dot"></i><div class="live-copy"><strong id="status">正在检测 Gecho 扩展…</strong><span id="status-detail">请在当前浏览器完成安装，连接成功后会自动继续。</span></div></div><p class="task-note" id="task-note">请使用安装扩展的同一个浏览器 Profile；如需登录平台，请先在浏览器中完成。</p></aside></section><section class="section"><h2 class="section-title">准备好后，任务将自动继续</h2><p class="section-lead">无需手动复制链接或重新发起请求，Bridge 会在扩展连接后完成后续步骤。</p><div class="progress"><article class="progress-card" id="step-browser"><div class="step-top"><span>步骤 01</span><i class="step-icon">✓</i></div><h3 class="step-title">启动正确的浏览器</h3><p class="step-copy" id="browser-copy">正在识别 Chrome 或 Edge。</p></article><article class="progress-card" id="step-extension"><div class="step-top"><span>步骤 02</span><i class="step-icon">⌁</i></div><h3 class="step-title">安装并连接扩展</h3><p class="step-copy">点击上方安装按钮，在官方商店确认“添加至 Chrome”。</p></article><article class="progress-card" id="step-task"><div class="step-top"><span>步骤 03</span><i class="step-icon">→</i></div><h3 class="step-title">继续当前任务</h3><p class="step-copy" id="task-copy">扩展就绪后自动打开任务页面并执行。</p></article></div></section><section class="section"><h2 class="section-title">Gecho 如何帮助你工作</h2><p class="section-lead">连接的是你的浏览器环境，因此可以在保留登录状态与人工控制的前提下执行任务。</p><div class="benefits"><article class="benefit"><div class="benefit-num">01 / 浏览器上下文</div><h3>保留登录状态</h3><p>在你自己的 Chrome 或 Edge Profile 中执行，避免重复登录与环境丢失。</p></article><article class="benefit"><div class="benefit-num">02 / 自动恢复</div><h3>任务不中断</h3><p>首次安装完成后，等待中的任务会自动恢复，无需回到对话重新发起。</p></article><article class="benefit"><div class="benefit-num">03 / 始终可控</div><h3>需要时人工接管</h3><p>登录、验证码或平台验证仍由你在浏览器中确认，过程清晰可见。</p></article></div></section><footer class="support"><div><strong>需要进一步了解 Gecho？</strong><span>可访问官网了解产品与支持信息；连接问题也可在此页重新检测。</span></div><div class="support-links"><a class="text-link" id="website" target="_blank" rel="noopener" hidden>访问官网</a><a class="text-link" id="tutorial" target="_blank" rel="noopener" hidden>使用教程</a></div></footer></main><script>const $=id=>document.getElementById(id);let state={};const taskNames={tiktok_search:'TikTok 搜索任务',tiktok_video_search:'TikTok 视频搜索任务',amazon_search:'Amazon 搜索任务',x_search:'X 搜索任务',search:'平台搜索任务'};function setLink(id,url){const el=$(id);el.hidden=!url;el.href=url||'#'}function setStep(id,mode){const el=$(id);el.classList.toggle('done',mode==='done');el.classList.toggle('active',mode==='active')}function taskName(action){return taskNames[action]||'浏览器自动化任务'}function render(message=''){const ready=state.stage==='ready';const hasBrowser=!!state.browser;const waiting=state.stage==='waiting_user_install_or_enable'||state.stage==='extension_not_connected';$('task-name').textContent=taskName(state.action);$('status').textContent=state.message||'正在检测 Gecho 扩展…';$('nav-status').textContent=ready?'浏览器已连接':waiting?'等待扩展连接':'浏览器准备中';$('live-dot').style.background=ready?'#19a86b':'#1d1e24';$('pulse').style.background=ready?'#19a86b':'#1d1e24';$('title').innerHTML=ready?'浏览器已<em>准备就绪</em>':'让 AI 在你的<em>真实浏览器</em>中完成任务';$('lead').textContent=ready?'Gecho 扩展已连接。Bridge 正在打开任务页面并继续当前操作。':'安装 Gecho 扩展后，AI 将在你已登录的浏览器环境中完成检索、采集与分析。当前任务会自动继续，无需回到 Trae 再次执行。';$('status-detail').textContent=ready?'连接已确认，当前任务将自动继续。':waiting?'请在官方商店完成安装，并保持浏览器窗口打开。':'Bridge 正在启动浏览器并检测扩展。';$('store').href=state.storeUrl||'#';$('store').style.pointerEvents=ready?'none':'auto';$('store').style.opacity=ready?'.55':'1';$('store').textContent=ready?'扩展已连接':'安装 Gecho 扩展';$('browser-copy').textContent=hasBrowser?('已选择 '+state.browser.toUpperCase()+'，请使用此浏览器完成安装。'):'正在识别 Chrome 或 Edge。';$('task-copy').textContent=ready?'正在打开任务页面并继续执行。':'扩展就绪后自动打开任务页面并执行。';setStep('step-browser',hasBrowser?'done':'active');setStep('step-extension',ready?'done':'active');setStep('step-task',ready?'active':'');setLink('website',state.websiteUrl);setLink('tutorial',state.tutorialUrl);if(message)$('feedback').textContent=message}async function refresh(message=''){try{const r=await fetch('/onboarding/status');state=await r.json();render(message)}catch(_){$('feedback').textContent='暂时无法连接 Bridge，请保持此页面打开后重试。'}}$('store').onclick=()=>{$('feedback').textContent='已打开官方扩展商店，请确认安装。'};$('recheck').onclick=async()=>{const r=await fetch('/onboarding/recheck',{method:'POST'});const s=await r.json();refresh(s.extensionConnected?'检测成功：扩展已连接。':'暂未检测到扩展，请完成安装或确认扩展已启用。')};refresh();setInterval(refresh,1500);</script></body></html>`;
}

function findFirstExistingPath(paths) {
  return paths.find((candidate) => {
    try {
      return !!candidate && fs.existsSync(candidate);
    } catch (_e) {
      return false;
    }
  }) || "";
}

function findFirstCommand(commands) {
  const pathEntries = String(process["env"].PATH || "").split(path.delimiter).filter(Boolean);
  const extensions = process.platform === "win32"
    ? String(process["env"].PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";")
    : [""];

  for (const command of commands) {
    for (const entry of pathEntries) {
      for (const extension of extensions) {
        const executable = path.join(entry, process.platform === "win32" ? `${command}${extension}` : command);
        if (fs.existsSync(executable)) return executable;
      }
    }
  }
  return "";
}

function getWindowsBrowserExecutable(browser) {
  const normalized = normalizeBrowserName(browser);
  const executable = normalized === "edge" ? "msedge.exe" : "chrome.exe";
  const vendorPath = normalized === "edge" ? ["Microsoft", "Edge", "Application"] : ["Google", "Chrome", "Application"];
  const roots = [
    process["env"].LOCALAPPDATA,
    process["env"].PROGRAMFILES,
    process["env"]["PROGRAMFILES(X86)"]
  ].filter(Boolean);

  return findFirstExistingPath(roots.map((root) => path.join(root, ...vendorPath, executable)));
}

function isBrowserInstalled(browser) {
  const normalized = normalizeBrowserName(browser);
  if (!normalized) return false;

  if (process.platform === "darwin") {
    const appName = normalized === "edge" ? "Microsoft Edge.app" : "Google Chrome.app";
    return !!findFirstExistingPath([
      path.join("/Applications", appName),
      path.join("/System/Applications", appName)
    ]);
  }

  if (process.platform === "win32") {
    return !!getWindowsBrowserExecutable(normalized);
  }

  return !!findFirstCommand(
    normalized === "edge"
      ? ["microsoft-edge", "microsoft-edge-stable"]
      : ["google-chrome", "google-chrome-stable"]
  );
}

function getBrowserToLaunch() {
  const configured = normalizeBrowserName(process["env"].GECHO_BROWSER);
  if (configured) return configured;
  if (lastBrowserConnection?.browser) return lastBrowserConnection.browser;

  // First use: prefer Chrome. If it is not installed, use Edge as a fallback.
  if (isBrowserInstalled("chrome")) return "chrome";
  if (isBrowserInstalled("edge")) return "edge";
  return "";
}

function getBrowserTargetUrl(action) {
  const normalizedAction = String(action || "").trim().toLowerCase();
  const platformHomeUrl = getCommerceHomeUrl(normalizedAction) || getCommunityHomeUrl(normalizedAction) || getWebsiteHomeUrl(normalizedAction) || getDiscoveryHomeUrl(normalizedAction);
  if (platformHomeUrl) return platformHomeUrl;
  if (normalizedAction.includes("tiktok") || normalizedAction === "search") {
    return "https://www.tiktok.com/";
  }
  if (normalizedAction.includes("amazon")) {
    return "https://www.amazon.com/";
  }
  if (normalizedAction.includes("x_") || normalizedAction === "x_search") {
    return "https://x.com/";
  }
  if (normalizedAction === "youtube_shorts_search") {
    return "https://www.youtube.com/";
  }
  if (normalizedAction === "facebook_reels_search") {
    return "https://www.facebook.com/";
  }
  return "about:blank";
}

function isBrowserRunning(browser) {
  const normalized = normalizeBrowserName(browser);
  if (!normalized) return false;
  try {
    if (process.platform === "darwin") {
      const executable = normalized === "edge"
        ? "/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
        : "/Google Chrome.app/Contents/MacOS/Google Chrome";
      return spawnSync("pgrep", ["-f", executable], { stdio: "ignore" }).status === 0;
    }
    if (process.platform === "win32") {
      const executable = normalized === "edge" ? "msedge.exe" : "chrome.exe";
      const result = spawnSync("tasklist", ["/FI", `IMAGENAME eq ${executable}`, "/NH"], { encoding: "utf8", windowsHide: true });
      return String(result.stdout || "").toLowerCase().includes(executable);
    }
    const executable = normalized === "edge" ? "microsoft-edge" : "google-chrome";
    return spawnSync("pgrep", ["-f", executable], { stdio: "ignore" }).status === 0;
  } catch (_e) {
    return false;
  }
}

function getBrowserWindowCount(browser) {
  if (process.platform !== "darwin") return null;
  if (!isBrowserRunning(browser)) return 0;
  const appName = normalizeBrowserName(browser) === "edge" ? "Microsoft Edge" : "Google Chrome";
  try {
    const result = spawnSync("osascript", ["-e", `tell application \"${appName}\" to count windows`], { encoding: "utf8" });
    if (result.status !== 0) return null;
    const count = Number(String(result.stdout || "").trim());
    return Number.isFinite(count) ? count : null;
  } catch (_e) {
    return null;
  }
}

function retainBridgeOwnedBrowser(preferredSessionId = "", browser = "") {
  let session = preferredSessionId ? bridgeOwnedBrowserSessions.get(preferredSessionId) : null;
  if (!session && browser) {
    session = Array.from(bridgeOwnedBrowserSessions.values())
      .filter((candidate) => candidate.browser === browser)
      .sort((a, b) => b.startedAt - a.startedAt)[0] || null;
  }
  if (!session) return "";
  if (session.closeTimer) {
    clearTimeout(session.closeTimer);
    session.closeTimer = null;
  }
  session.activeTaskCount += 1;
  return session.id;
}

function closeBrowserApplication(browser, closeMode = "application") {
  const normalized = normalizeBrowserName(browser);
  if (!normalized) return;
  if (process.platform === "darwin") {
    if (closeMode === "window") {
      const appName = normalized === "edge" ? "Microsoft Edge" : "Google Chrome";
      spawn("osascript", ["-e", `tell application \"${appName}\" to close front window`], { detached: true, stdio: "ignore" }).unref();
      return;
    }
    const executable = normalized === "edge"
      ? "/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
      : "/Google Chrome.app/Contents/MacOS/Google Chrome";
    spawn("pkill", ["-TERM", "-f", executable], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  if (process.platform === "win32") {
    const executable = normalized === "edge" ? "msedge.exe" : "chrome.exe";
    spawn("taskkill", ["/IM", executable, "/T", "/F"], { detached: true, windowsHide: true, stdio: "ignore" }).unref();
    return;
  }
  const executable = normalized === "edge" ? "microsoft-edge" : "google-chrome";
  spawn("pkill", ["-TERM", "-f", executable], { detached: true, stdio: "ignore" }).unref();
}

function releaseBridgeOwnedBrowser(sessionId, reason) {
  const session = sessionId ? bridgeOwnedBrowserSessions.get(sessionId) : null;
  if (!session) return;
  session.activeTaskCount = Math.max(0, session.activeTaskCount - 1);
  if (!AUTO_CLOSE_LAUNCHED_BROWSER || session.activeTaskCount > 0 || session.closeTimer) return;
  traceBridgeEvent("bridge_browser_closing", { browser: session.browser, reason });
  session.closeTimer = setTimeout(() => {
    if (session.activeTaskCount === 0) {
      closeBrowserApplication(session.browser, session.closeMode);
      bridgeOwnedBrowserSessions.delete(session.id);
    }
  }, 300);
  session.closeTimer.unref?.();
}

function getBrowserLaunchSpec(browser, targetUrls = ["about:blank"]) {
  const normalized = normalizeBrowserName(browser);
  const appName = normalized === "edge" ? "Microsoft Edge" : "Google Chrome";
  const profileId = normalizeProfileId(lastBrowserConnection?.profileId);
  const profileArgs = profileId ? ["--profile-directory", profileId] : [];
  const urls = (Array.isArray(targetUrls) ? targetUrls : [targetUrls])
    .filter((url) => typeof url === "string" && /^(https?:|about:)/.test(url));
  const launchUrls = urls.length > 0 ? urls : ["about:blank"];

  if (!normalized) return null;

  if (process.platform === "darwin") {
    // When no specific profile is required, hand URLs to the app directly.
    // macOS/Chrome then opens them as tabs in the existing front window (or in
    // one newly-created window) instead of silently ignoring --args for an
    // already-running Chrome process.
    if (!profileId) {
      return {
        command: "open",
        args: ["-a", appName, ...launchUrls]
      };
    }
    return {
      command: "open",
      args: ["-a", appName, "--args", ...profileArgs, "--new-window", ...launchUrls]
    };
  }

  if (process.platform === "win32") {
    const browserPath = getWindowsBrowserExecutable(normalized);
    if (browserPath) {
      return {
        command: browserPath,
        args: [...profileArgs, "--new-window", ...launchUrls]
      };
    }

    const executable = normalized === "edge" ? "msedge" : "chrome";
    return {
      command: "cmd.exe",
      args: ["/d", "/s", "/c", "start", "", executable, ...profileArgs, "--new-window", ...launchUrls]
    };
  }

  const executable = findFirstCommand(
    normalized === "edge"
      ? ["microsoft-edge", "microsoft-edge-stable"]
      : ["google-chrome", "google-chrome-stable"]
  ) || (normalized === "edge" ? "microsoft-edge" : "google-chrome");

  return {
    command: executable,
    args: [...profileArgs, "--new-window", ...launchUrls]
  };
}

async function launchBrowserForExtension(action, targetUrlsOverride = null) {
  if (!AUTO_LAUNCH_BROWSER) {
    return { attempted: false, launched: false, reason: "disabled" };
  }

  const browser = getBrowserToLaunch();
  const targetUrls = targetUrlsOverride || [getBrowserTargetUrl(action)];
  const spec = getBrowserLaunchSpec(browser, targetUrls);
  if (!spec) {
    return { attempted: false, launched: false, reason: "browser_unknown" };
  }

  if (browserLaunchPromise) return browserLaunchPromise;
  if (Date.now() - lastBrowserLaunchAt < AUTO_LAUNCH_BROWSER_COOLDOWN_MS) {
    return { attempted: false, launched: false, browser, reason: "cooldown" };
  }
  lastBrowserLaunchAt = Date.now();
  const browserWasRunning = isBrowserRunning(browser);
  const browserWindowCount = getBrowserWindowCount(browser);

  // 首次启动已经打开了 onboarding 时，后续 Agent 紧接着发起任务不要再
  // 打开第二个 onboarding 标签页；沿用当前浏览器窗口即可。
  const requestedOnboarding = targetUrls.includes(getOnboardingUrl());
  if (requestedOnboarding && browserWasRunning && firstStartOnboardingOpenedAt && Date.now() - firstStartOnboardingOpenedAt < 10 * 60 * 1000) {
    traceBridgeEvent("onboarding_page_reused_for_action", { browser, url: getOnboardingUrl() });
    return { attempted: true, launched: true, browser, targetUrls, browserWasRunning, browserWindowCount, reusedExistingOnboarding: true };
  }

  browserLaunchPromise = new Promise((resolve) => {
    if (AUTO_LAUNCH_BROWSER_DRY_RUN) {
      console.log(`🧪 Browser launch dry run: ${browser}`);
      resolve({ attempted: true, launched: true, browser, targetUrls, browserWasRunning, dryRun: true });
      return;
    }

    let child;
    try {
      child = spawn(spec.command, spec.args, {
        // A detached Windows process starts in a separate process group. That
        // extra isolation is not needed for a GUI browser after unref(), and
        // can prevent an extension service worker from reconnecting when the
        // bridge itself was started by a desktop MCP host.
        detached: process.platform !== "win32",
        stdio: "ignore",
        windowsHide: true
      });
    } catch (e) {
      resolve({ attempted: true, launched: false, browser, reason: e.message });
      return;
    }

    child.once("error", (e) => {
      resolve({ attempted: true, launched: false, browser, reason: e.message });
    });
    child.once("spawn", () => {
      child.unref();
      console.log(`🌐 Started ${browser} while waiting for the extension connection (${targetUrls.join(", ")})`);
      let bridgeBrowserSessionId = "";
      const ownsLaunchedWindow = process.platform === "darwin"
        ? browserWindowCount === 0
        : !browserWasRunning;
      if (ownsLaunchedWindow) {
        const session = {
          id: `bridge-browser-${Date.now()}-${bridgeBrowserSessionCounter++}`,
          browser,
          activeTaskCount: 0,
          startedAt: Date.now(),
          closeMode: process.platform === "darwin" ? "window" : "application",
          closeTimer: null
        };
        bridgeOwnedBrowserSessions.set(session.id, session);
        bridgeBrowserSessionId = session.id;
      }
      resolve({ attempted: true, launched: true, browser, targetUrls, browserWasRunning, browserWindowCount, bridgeBrowserSessionId });
    });
  });

  try {
    return await browserLaunchPromise;
  } finally {
    browserLaunchPromise = null;
  }
}

function waitForExtensionConnection(timeoutMs = EXTENSION_CONNECT_TIMEOUT_MS, preferredBrowser = "") {
  return new Promise((resolve) => {
    if (isExtensionConnected(preferredBrowser)) return resolve(true);

    let waited = 0;
    const checkTimer = setInterval(() => {
      waited += EXTENSION_CONNECT_POLL_MS;
      if (isExtensionConnected(preferredBrowser)) {
        clearInterval(checkTimer);
        resolve(true);
      } else if (waited >= timeoutMs) {
        clearInterval(checkTimer);
        resolve(false);
      }
    }, EXTENSION_CONNECT_POLL_MS);
  });
}

async function waitForExtensionReadyGracePeriod(preferredBrowser = "") {
  const remainingMs = Math.max(0, EXTENSION_READY_GRACE_MS - (Date.now() - lastExtensionConnectedAt));
  if (remainingMs === 0) return isExtensionConnected(preferredBrowser);

  traceBridgeEvent("extension_ready_grace_wait_started", { remainingMs });
  await new Promise(resolve => setTimeout(resolve, remainingMs));
  const connected = isExtensionConnected(preferredBrowser);
  traceBridgeEvent("extension_ready_grace_wait_finished", { connected });
  return connected;
}

async function ensureExtensionConnection(action) {
  const preferredBrowser = getBrowserToLaunch();
  const existingConnection = getOpenExtensionConnection(preferredBrowser);
  if (existingConnection) {
    updateOnboardingRuntime({ stage: "ready", action, browser: existingConnection.browser });
    traceBridgeEvent("extension_already_connected", { action });
    return { connected: true, socket: existingConnection.socket, browser: existingConnection.browser, launch: { attempted: false, launched: false, reason: "already_connected" } };
  }

  traceBridgeEvent("extension_connection_wait_started", { action });
  const browserToLaunch = preferredBrowser;
  // 安装状态不能靠旧的本地记录判断：用户可能卸载、禁用，或换了 Profile。
  // 未连接时始终先进入 onboarding，不要抢先打开业务页。这样用户能清楚地
  // 看到安装与连接状态，而不是在 TikTok/Amazon 的空白任务页里迷失。
  const initialTargetUrls = [getOnboardingUrl()];
  const launch = await launchBrowserForExtension(action, initialTargetUrls);
  let onboarding = null;
  let phase = "browser_starting";
  updateOnboardingRuntime({ stage: "browser_starting", action, browser: launch.browser || browserToLaunch });
  console.log(
    `⏳ Extension not connected yet. Waiting up to ${EXTENSION_RECONNECT_PROBE_TIMEOUT_MS / 1000}s ` +
    `(action: ${action}, browser: ${launch.browser || "unknown"})`
  );
  let connected = await waitForExtensionConnection(Math.min(EXTENSION_CONNECT_TIMEOUT_MS, EXTENSION_RECONNECT_PROBE_TIMEOUT_MS), launch.browser);

  if (!connected && launch.browser) {
    phase = "waiting_user_install_or_enable";
    // 商店页只应由用户在 onboarding 中主动打开：自动打开会抢焦点、产生
    // 重复标签页，也让“为什么突然打开页面”变得不清楚。
    onboarding = { opened: false, url: getExtensionStoreUrl(launch.browser), reason: "user_action_required" };
    if (!launch.launched) openOnboardingPage(launch.browser);
    updateOnboardingRuntime({
      stage: "waiting_user_install_or_enable",
      action,
      browser: launch.browser,
      storeUrl: onboarding.url,
      onboardingUrl: getOnboardingUrl()
    });
    console.log(
      `🧩 Extension not connected. Onboarding is open; waiting up to ` +
      `${EXTENSION_ONBOARDING_TIMEOUT_MS / 1000}s for installation or enablement.`
    );
    traceBridgeEvent("extension_onboarding_wait_started", {
      action,
      browser: launch.browser,
      storeUrl: onboarding.url,
      onboardingUrl: getOnboardingUrl(),
      timeoutMs: EXTENSION_ONBOARDING_TIMEOUT_MS
    });
    connected = await waitForExtensionConnection(EXTENSION_ONBOARDING_TIMEOUT_MS, launch.browser);
  }

  const ready = connected && await waitForExtensionReadyGracePeriod(launch.browser);
  const selectedConnection = ready ? getOpenExtensionConnection(launch.browser) : null;
  if (ready) {
    persistOnboardingState({ completedAt: Date.now(), completedBrowser: lastBrowserConnection?.browser || launch.browser || "" });
    phase = "ready";
    const browser = selectedConnection?.browser || launch.browser;
    const taskTargetUrl = getBrowserTargetUrl(action);
    // 任务页由扩展根据 action 统一打开。Bridge 不再额外打开 TikTok 首页，
    // 避免出现“首页 + 搜索页”两个重复标签页。
    traceBridgeEvent("task_page_delegated_to_extension", { action, browser, expectedUrl: taskTargetUrl });
    updateOnboardingRuntime({ stage: "ready", action, browser, taskTargetUrl });
  } else if (!launch.browser) {
    phase = "browser_not_found";
    updateOnboardingRuntime({ stage: "extension_not_connected", action, browser: "" });
  } else {
    phase = "extension_not_connected";
    updateOnboardingRuntime({ stage: "extension_not_connected", action, browser: launch.browser });
  }
  traceBridgeEvent("extension_connection_wait_finished", {
    action,
    connected: ready,
    phase,
    browser: launch.browser || "",
    launchReason: launch.reason || ""
  });
  return { connected: ready && !!selectedConnection, socket: selectedConnection?.socket || null, browser: selectedConnection?.browser || launch.browser || "", launch, onboarding, phase };
}

function extensionConnectionError(connection) {
  const launch = connection?.launch || {};
  const details = [];
  if (launch.reason === "browser_unknown") {
    details.push("Bridge has not identified a browser yet. Open Edge or Chrome with the Gecho extension once, then retry.");
  } else if (launch.reason === "disabled") {
    details.push("Automatic browser launch is disabled (GECHO_AUTO_LAUNCH_BROWSER=0).");
  } else if (launch.reason === "cooldown") {
    details.push(`${launch.browser} was started recently; it did not reconnect in time.`);
  } else if (launch.attempted && !launch.launched) {
    details.push(`Failed to start ${launch.browser || "the saved browser"}: ${launch.reason || "unknown error"}`);
  } else if (launch.attempted) {
    details.push(`${launch.browser} was started, but its extension did not connect in time.`);
  }

  if (connection?.phase === "waiting_user_install_or_enable") {
    details.push("The browser is open and Bridge waited for installation or enablement, but the extension did not reconnect.");
  }

  if (rejectedExtensionOrigin) {
    details.push(`Another extension was refused: ${rejectedExtensionOrigin}. If it is your own development build of Gecho, run: gecho-bridge-server allow-extension ${rejectedExtensionOrigin.slice("chrome-extension://".length)}`);
  }

  if (connection?.onboarding?.url) {
    details.push(`Install or enable the Gecho extension here: ${connection.onboarding.url}`);
  }

  return [
    "Extension not connected.",
    ...details,
    "Check that the Gecho extension is installed, enabled, and signed in for that browser profile."
  ].join(" ");
}

lastBrowserConnection = loadLastBrowserConnection();

function sanitizeJobForDisk(job = {}) {
  const copy = { ...job };
  // 结果大数组不落盘，避免文件膨胀与频繁 I/O
  delete copy.data;
  return copy;
}

function saveJobDetailToDisk(jobId, job) {
  try {
    if (!jobId || !job) return;
    ensureJobDetailsDirReady();
    const detailPath = getJobDetailPath(jobId);
    enqueueWrite(
      async () => {
        await writeFileAtomicAsync(detailPath, JSON.stringify(sanitizeJobForDisk(job)));
      },
      `persist_job_detail:${jobId}`
    );
  } catch (e) {
    console.error(`Failed to persist async job detail [${jobId}]:`, e.message);
  }
}

function deleteJobArtifacts(jobId) {
  const detailPath = getJobDetailPath(jobId);
  enqueueWrite(
    async () => {
      try {
        await fs.promises.unlink(detailPath);
      } catch (_e) {}
    },
    `delete_job_detail:${jobId}`
  );
}

function runJobCleanup() {
  try {
    const now = Date.now();
    const entries = Array.from(asyncJobs.entries());
    const isExpired = (job) => {
      const ts = Number(job?.lastUpdateAt || job?.completedAt || job?.createdAt || 0);
      return ts > 0 && now - ts > JOB_TTL_MS;
    };
    const isRunning = (job) => String(job?.status || "") === "running";

    // 1) TTL 清理（仅清理非 running）
    for (const [jobId, job] of entries) {
      if (!isRunning(job) && isExpired(job)) {
        asyncJobs.delete(jobId);
        deleteJobArtifacts(jobId);
      }
    }

    // 2) 数量上限清理（保留最新，优先保留 running）
    if (asyncJobs.size > MAX_PERSISTED_JOBS) {
      const sorted = Array.from(asyncJobs.entries())
        .sort((a, b) => {
          const at = Number(a[1]?.lastUpdateAt || a[1]?.createdAt || 0);
          const bt = Number(b[1]?.lastUpdateAt || b[1]?.createdAt || 0);
          return at - bt;
        });
      let needDrop = asyncJobs.size - MAX_PERSISTED_JOBS;
      for (const [jobId, job] of sorted) {
        if (needDrop <= 0) break;
        if (isRunning(job)) continue;
        asyncJobs.delete(jobId);
        deleteJobArtifacts(jobId);
        needDrop--;
      }
    }

    // 3) requestIndex 与 jobs 对齐清理
    for (const [requestId, ref] of Array.from(requestIndex.entries())) {
      if (!ref?.jobId || !asyncJobs.has(ref.jobId)) {
        requestIndex.delete(requestId);
      }
    }

    schedulePersistAsyncJobs();
    schedulePersistRequestIndex();
  } catch (e) {
    console.error("Job cleanup failed:", e.message);
  }
}

function loadJobDetailFromDisk(jobId) {
  try {
    if (!jobId) return null;
    const detailPath = getJobDetailPath(jobId);
    if (!fs.existsSync(detailPath)) return null;
    const raw = fs.readFileSync(detailPath, "utf8");
    return JSON.parse(raw || "{}");
  } catch (e) {
    console.error(`Failed to load async job detail [${jobId}] from disk:`, e.message);
    return null;
  }
}

function saveAsyncJobsToDiskNow() {
  try {
    ensureJobsDirReady();
    const payload = {
      savedAt: Date.now(),
      jobIds: Array.from(asyncJobs.keys())
    };
    enqueueWrite(
      async () => {
        await writeFileAtomicAsync(JOBS_STORE_PATH, JSON.stringify(payload));
      },
      "persist_job_ids"
    );
  } catch (e) {
    console.error("Failed to persist async jobs:", e.message);
  }
}

function saveRequestIndexToDiskNow() {
  try {
    ensureJobsDirReady();
    const payload = {
      savedAt: Date.now(),
      requests: Object.fromEntries(requestIndex)
    };
    enqueueWrite(
      async () => {
        await writeFileAtomicAsync(REQUEST_INDEX_PATH, JSON.stringify(payload));
      },
      "persist_request_index"
    );
  } catch (e) {
    console.error("Failed to persist request index:", e.message);
  }
}

function schedulePersistAsyncJobs() {
  if (persistJobsTimer) return;
  persistJobsTimer = setTimeout(() => {
    persistJobsTimer = null;
    saveAsyncJobsToDiskNow();
  }, 250);
}

function schedulePersistRequestIndex() {
  if (persistRequestIndexTimer) return;
  persistRequestIndexTimer = setTimeout(() => {
    persistRequestIndexTimer = null;
    saveRequestIndexToDiskNow();
  }, 250);
}

function loadAsyncJobsFromDisk() {
  let raw = "";
  try {
    if (!fs.existsSync(JOBS_STORE_PATH)) return;
    raw = fs.readFileSync(JOBS_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw || "{}");
    const jobIds = Array.isArray(parsed.jobIds) ? parsed.jobIds : [];
    for (const jobId of jobIds) {
      const detail = loadJobDetailFromDisk(jobId);
      if (detail && typeof detail === "object") {
        asyncJobs.set(jobId, detail);
      } else {
        asyncJobs.set(jobId, {
          status: "error",
          stage: "restored_from_jobid_only",
          jobId,
          restoredAt: Date.now(),
          error: "Job restored from disk by jobId only; detailed metadata not found."
        });
      }
    }

    // 向后兼容: 旧版本使用 jobs 对象落盘
    const legacyJobs = parsed.jobs && typeof parsed.jobs === "object" ? parsed.jobs : {};
    for (const [jobId, job] of Object.entries(legacyJobs)) {
      if (!asyncJobs.has(jobId)) {
        asyncJobs.set(jobId, job);
      }
    }
    console.log(`♻️ Restored async jobs from disk: ${asyncJobs.size}`);
  } catch (e) {
    console.error("Failed to load async jobs from disk:", e.message);
    // 文件损坏时自动备份并重置，避免后续持续读坏文件
    try {
      if (raw && fs.existsSync(JOBS_STORE_PATH)) {
        ensureJobsDirReady();
        const backupPath = path.join(JOBS_DIR, `.async_jobs.corrupt-${Date.now()}.json`);
        fs.renameSync(JOBS_STORE_PATH, backupPath);
        console.error(`Corrupted async jobs file moved to: ${backupPath}`);
      }
    } catch (backupErr) {
      console.error("Failed to backup corrupted async jobs file:", backupErr.message);
    }
  }
}

/** 批量任务由服务控制进度，重启后无法继续；已完成的目标在结果文件里。 */
function failInterruptedBatches() {
  for (const [jobId, job] of asyncJobs) {
    if (job?.action !== "batch_collect" || job.status !== "running") continue;
    updateJob(jobId, {
      status: "error", stage: "interrupted",
      error: `The Bridge restarted during this batch (${job.stage}). Finished targets, if any, are saved in ${job.anticipatedSavePath}.`
    });
  }
}

function loadRequestIndexFromDisk() {
  try {
    if (!fs.existsSync(REQUEST_INDEX_PATH)) return;
    const raw = fs.readFileSync(REQUEST_INDEX_PATH, "utf8");
    const parsed = JSON.parse(raw || "{}");
    const requests = parsed.requests && typeof parsed.requests === "object" ? parsed.requests : {};
    for (const [requestId, ref] of Object.entries(requests)) {
      if (ref && typeof ref === "object" && ref.jobId) {
        requestIndex.set(requestId, ref);
      }
    }
    console.log(`♻️ Restored request index from disk: ${requestIndex.size}`);
  } catch (e) {
    console.error("Failed to load request index from disk:", e.message);
  }
}

function checkJobsStoreWritable() {
  try {
    ensureJobsDirReady();
    const probePath = path.join(JOBS_DIR, `.jobs_write_probe_${process.pid}`);
    fs.writeFileSync(probePath, "ok", "utf8");
    fs.unlinkSync(probePath);
  } catch (e) {
    console.error(`Jobs store is not writable: ${JOBS_DIR}`);
    console.error(`Reason: ${e.message}`);
  }
}

function getJobFromDisk(jobId) {
  try {
    if (!jobId || !fs.existsSync(JOBS_STORE_PATH)) return null;
    const detail = loadJobDetailFromDisk(jobId);
    if (detail && typeof detail === "object") {
      return detail;
    }
    const raw = fs.readFileSync(JOBS_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw || "{}");
    const jobIds = Array.isArray(parsed.jobIds) ? parsed.jobIds : [];
    if (jobIds.includes(jobId)) {
      return {
        status: "error",
        stage: "restored_from_jobid_only",
        jobId,
        restoredAt: Date.now(),
        error: "Job restored from disk by jobId only; detailed metadata not found."
      };
    }

    // 向后兼容: 旧版本 jobs 对象
    const jobs = parsed.jobs && typeof parsed.jobs === "object" ? parsed.jobs : {};
    return jobs[jobId] || null;
  } catch (e) {
    console.error("Failed to read job from disk:", e.message);
    return null;
  }
}

function decodeBase64Utf8(value) {
  try {
    return Buffer.from(String(value || ""), "base64").toString("utf8");
  } catch (_e) {
    return "";
  }
}

function normalizeQuery(rawQuery, queryB64) {
  const queryText = String(rawQuery || "").trim();
  const decodedFromB64 = decodeBase64Utf8(queryB64).trim();
  if (decodedFromB64) {
    if (!queryText || /^[?？]+$/.test(queryText)) {
      return decodedFromB64;
    }
  }
  if (!queryText) {
    return "";
  }
  try {
    if (/%[0-9A-Fa-f]{2}/.test(queryText)) {
      return decodeURIComponent(queryText);
    }
  } catch (_e) {}
  return queryText;
}

function toSafeFileName(name) {
  const value = String(name || "").trim();
  const replaced = value
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 80);
  const fallback = `query_${Date.now()}`;
  const candidate = replaced || fallback;
  const upper = candidate.toUpperCase();
  const reserved = new Set([
    "CON","PRN","AUX","NUL",
    "COM1","COM2","COM3","COM4","COM5","COM6","COM7","COM8","COM9",
    "LPT1","LPT2","LPT3","LPT4","LPT5","LPT6","LPT7","LPT8","LPT9"
  ]);
  return reserved.has(upper) ? `${candidate}_` : candidate;
}

function updateJob(jobId, patch) {
  const prev = asyncJobs.get(jobId) || {};
  const next = { ...prev, ...patch, lastUpdateAt: Date.now() };
  asyncJobs.set(jobId, next);
  saveJobDetailToDisk(jobId, next);
  schedulePersistAsyncJobs();
  return next;
}

function appendJobEvent(jobId, message, extra = {}) {
  const prev = asyncJobs.get(jobId) || {};
  const events = Array.isArray(prev.events) ? prev.events.slice(-14) : [];
  events.push({ at: Date.now(), message, ...extra });
  const next = { ...prev, events, lastUpdateAt: Date.now() };
  asyncJobs.set(jobId, next);
  saveJobDetailToDisk(jobId, next);
  schedulePersistAsyncJobs();
}

function parseJobIdAndAttemptFromRequestId(requestId) {
  const value = String(requestId || "");
  const idx = value.lastIndexOf(":a");
  if (idx <= 0) return { jobId: "", attempt: 0 };
  const jobId = value.slice(0, idx);
  const attempt = Number(value.slice(idx + 2)) || 0;
  return { jobId, attempt };
}

function resultFileName(action, params) {
  return buildResultFileName(action, params, toSafeFileName);
}

/** 历史只是附加记录，写入失败不影响本次结果。 */
async function keepHistory(action, params, { data, meta }) {
  try {
    return await saveResultHistory({ dataDir: JOBS_DIR, fileName: resultFileName(action, params), action, params, data, meta });
  } catch (error) {
    traceBridgeEvent("history_write_failed", { action, error: error.message });
    return "";
  }
}

function getTargetSavePathFromJob(job) {
  if (!job || typeof job !== "object") return "";
  if (job.anticipatedSavePath) return String(job.anticipatedSavePath);
  const action = String(job.action || "result");
  const query = String(job.query || action);
  const safeName = toSafeFileName(query);
  const prefix = query ? `${toSafeFileName(action)}_` : "";
  return path.join(JOBS_DIR, `${prefix}${safeName}_results.json`);
}

function finalizeAsyncJobResult(jobId, result, attempt = 0) {
  let job = asyncJobs.get(jobId);
  if (!job) {
    job = getJobFromDisk(jobId);
    if (job) asyncJobs.set(jobId, job);
  }
  if (!job) return;

  appendJobEvent(jobId, "attempt_result_received", { attempt });
  const actionResult = normalizeActionResult(result);
  const resultData = actionResult.data;
  const resultMetadata = getActionResultMetadata(actionResult);
  const hardFailure = isHardActionResultFailure(actionResult);

  const completeWith = (savePath = "", saveWarning = "", historyPath = "") => {
    if (hardFailure) {
      const error = actionResult.errorMessage || actionResult.errorCode || "Plugin action failed";
      updateJob(jobId, {
        status: "error",
        stage: "business_error",
        error,
        ...resultMetadata
      });
      appendJobEvent(jobId, "job_error", {
        error: String(error),
        errorCode: actionResult.errorCode || ""
      });
    } else if (Array.isArray(resultData)) {
      updateJob(jobId, {
        status: "completed",
        stage: "completed",
        data: resultData,
        savePath,
        saveWarning,
        historyPath,
        completedAt: Date.now(),
        ...resultMetadata
      });
      appendJobEvent(jobId, "job_completed", { count: resultData.length, savePath: savePath || "" });
    } else if (resultData && typeof resultData === "object" && resultData.error) {
      updateJob(jobId, {
        status: "error",
        stage: "business_error",
        error: resultData.error,
        ...resultMetadata
      });
      appendJobEvent(jobId, "job_error", { error: String(resultData.error) });
    } else {
      updateJob(jobId, {
        status: "error",
        stage: "invalid_result",
        error: "Plugin returned non-array result for async insight",
        ...resultMetadata
      });
      appendJobEvent(jobId, "job_error", { error: "non_array_result" });
    }
  };

  if (!hardFailure && Array.isArray(resultData) && resultData.length > 0) {
    const fixedPath = getTargetSavePathFromJob(job);
    enqueueWrite(
      async () => {
        const historyPath = await keepHistory(String(job.action || "result"), job.params || { query: job.query }, actionResult);
        try {
          await fs.promises.mkdir(path.dirname(fixedPath), { recursive: true });
          await fs.promises.writeFile(fixedPath, JSON.stringify(resultData, null, 2), "utf8");
          completeWith(fixedPath, job.saveWarning || "", historyPath);
        } catch (e) {
          completeWith("", e.message || "failed_to_write_result_file", historyPath);
        }
      },
      `write_result_file:${jobId}`
    );
    return;
  }

  completeWith("", "");
}

function resolveJobRefByRequestId(requestId) {
  if (!requestId) return { jobId: "", attempt: 0 };
  const persistedRef = requestIndex.get(requestId);
  if (persistedRef?.jobId) {
    return {
      jobId: String(persistedRef.jobId),
      attempt: Number(persistedRef.attempt || 0)
    };
  }
  return parseJobIdAndAttemptFromRequestId(requestId);
}

function getServiceSourceMtimeMs() {
  try {
    return Math.floor(fs.statSync(__filename).mtimeMs);
  } catch (_e) {
    return 0;
  }
}

function getScheduledApiAllowedOrigins() {
  const origins = new Set();
  try {
    origins.add(new URL(GECHO_WEBSITE_URL).origin);
  } catch (_e) {
    origins.add("https://gecho.ai");
  }
  const configured = String(process["env"].GECHO_SCHEDULED_ALLOWED_ORIGINS || "");
  for (const origin of configured.split(",").map((value) => value.trim()).filter(Boolean)) {
    origins.add(origin.replace(/\/$/, ""));
  }
  if (process["env"].GECHO_SCHEDULED_ALLOW_LOCALHOST === "1") {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  return origins;
}

function getScheduledApiToken(req) {
  const authorization = String(req.headers.authorization || "");
  if (/^Bearer\s+/i.test(authorization)) return authorization.replace(/^Bearer\s+/i, "").trim();
  return String(req.headers["x-gecho-bridge-token"] || "").trim();
}

function isScheduledApiAuthorized(req) {
  const expectedToken = String(process["env"].GECHO_BRIDGE_API_TOKEN || "").trim();
  if (expectedToken && getScheduledApiToken(req) !== expectedToken) return false;
  return true;
}

const isScheduledPath = (pathname) => pathname === "/scheduled-jobs" || pathname.startsWith("/scheduled-jobs/");

/** 官网只需要定时任务和连接状态，不能直接发起采集或关闭服务。 */
const isWebsitePath = (pathname) => pathname === "/ping" || isScheduledPath(pathname);

/** 返回拒绝原因，允许时返回空字符串。 */
function rejectLocalRequest(req) {
  return rejectHttpRequest(req, {
    pathname: String(req.url || "").split("?")[0],
    port: HTTP_PORT,
    websiteOrigins: getScheduledApiAllowedOrigins(),
    isWebsitePath,
    // 引导页可能从其他页面点进来。
    isPublicPage: (pathname) => pathname === ONBOARDING_PATH
  });
}

function applyScheduledApiCors(req, res) {
  const origin = requestOrigin(req);
  if (origin && getScheduledApiAllowedOrigins().has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Gecho-Bridge-Token");
  }
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      // 超出后不再保存，读完剩余内容才能把错误返回给调用方。
      if (size <= maxBytes) chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > maxBytes) {
        const error = new Error("Request body is too large");
        error.code = "REQUEST_BODY_TOO_LARGE";
        return reject(error);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (_error) {
        const error = new Error("Request body must be valid JSON");
        error.code = "INVALID_JSON";
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

const BODY_ERROR_STATUS = { REQUEST_BODY_TOO_LARGE: 413, INVALID_JSON: 400 };

function sendJson(res, payload, statusCode = 200) {
  res.statusCode = statusCode;
  return res.end(JSON.stringify(payload));
}

function requireScheduledApiAccess(req, res) {
  if (isScheduledApiAuthorized(req)) return true;
  sendJson(res, {
    error: "Scheduled task API access is not allowed for this origin or token"
  }, 403);
  return false;
}

function resolveMissingActionResultRequestId(parsed) {
  const embeddedRequestId = String(
    parsed?.data?.requestId ||
    parsed?.data?.jobId ||
    parsed?.data?.activeRequestId ||
    ""
  );
  if (embeddedRequestId && (pendingRequests.has(embeddedRequestId) || resolveJobRefByRequestId(embeddedRequestId).jobId)) {
    return embeddedRequestId;
  }

  if (lastDispatchedRequestId && pendingRequests.has(lastDispatchedRequestId)) {
    return lastDispatchedRequestId;
  }

  const pendingEntries = Array.from(pendingRequests.entries());
  if (pendingEntries.length === 1) {
    return pendingEntries[0][0];
  }

  const asyncEntries = pendingEntries.filter(([, pending]) => pending?.jobId);
  if (asyncEntries.length === 1) {
    return asyncEntries[0][0];
  }

  const insightEntries = pendingEntries.filter(([, pending]) => pending?.action === "tiktok_insight");
  if (insightEntries.length === 1) {
    return insightEntries[0][0];
  }

  const newestPending = pendingEntries
    .filter(([, pending]) => Number(pending?.startedAt || 0) > 0)
    .sort((a, b) => Number(b[1]?.startedAt || 0) - Number(a[1]?.startedAt || 0))[0];
  if (newestPending) {
    return newestPending[0];
  }

  if (lastDispatchedRequestId) {
    const lastRef = resolveJobRefByRequestId(lastDispatchedRequestId);
    if (lastRef.jobId) {
      return lastDispatchedRequestId;
    }
  }

  return "";
}

function resolveActionResultByRequestId(requestId, result, sourceLabel) {
  const pending = pendingRequests.get(requestId);
  if (pending) {
    clearTimeout(pending.timeoutId);
    pending.resolve(result);
    pendingRequests.delete(requestId);
    return true;
  }

  const parsedRef = resolveJobRefByRequestId(requestId);
  if (parsedRef.jobId) {
    console.warn(`WARN action_result ${sourceLabel} recovered by request ref: requestId=${requestId}, jobId=${parsedRef.jobId}`);
    finalizeAsyncJobResult(parsedRef.jobId, result, parsedRef.attempt);
    return true;
  }

  return false;
}

function hydrateJobWithDataFromFile(job) {
  if (!job || typeof job !== "object") return job;
  if (Array.isArray(job.data)) return job;
  if (job.status !== "completed" || !job.savePath) return job;
  try {
    if (!fs.existsSync(job.savePath)) return job;
    const raw = fs.readFileSync(job.savePath, "utf8");
    const data = JSON.parse(raw || "[]");
    if (!Array.isArray(data)) return job;
    return { ...job, data };
  } catch (_e) {
    return job;
  }
}

async function traceExtensionConnection(action, requestId) {
  const start = Date.now();
  traceBridgeEvent("connection_check", { requestId });
  try {
    const connection = await ensureExtensionConnection(action);
    traceBridgeEvent(connection.connected ? "connection_ready" : "connection_unavailable", {
      requestId, elapsedMs: Date.now() - start
    });
    return connection;
  } catch (error) {
    traceBridgeEvent("connection_failed", { requestId, elapsedMs: Date.now() - start });
    throw error;
  }
}

async function runAsyncAttempt({ jobId, action, params, payload, attempt }) {
  const requestId = `${jobId}:a${attempt}`;
  const connection = await traceExtensionConnection(action, requestId);
  if (!connection.connected) {
    updateJob(jobId, {
      status: "error",
      stage: "extension_disconnected",
      error: extensionConnectionError(connection)
    });
    return;
  }
  const bridgeBrowserSessionId = retainBridgeOwnedBrowser(connection.launch?.bridgeBrowserSessionId, connection.browser);

  lastDispatchedRequestId = requestId;
  traceBridgeEvent("action_dispatched", { action, requestId, async: true });
  requestIndex.set(requestId, { jobId, attempt, updatedAt: Date.now() });
  schedulePersistRequestIndex();
  appendJobEvent(jobId, "attempt_started", { attempt, requestId });
  updateJob(jobId, {
    status: "running",
    stage: "awaiting_extension_result",
    attempt,
    activeRequestId: requestId
  });

  const timeoutId = setTimeout(() => {
    pendingRequests.delete(requestId);
    traceBridgeEvent("action_timeout", { requestId, async: true });
    // Keep requestIndex for a while so a late extension result can still be
    // associated with its async job after the attempt timeout fires.
    schedulePersistRequestIndex();
    const job = asyncJobs.get(jobId);
    if (!job || job.status !== "running") return;
    const timedOutAttempt = Number(job.attempt || attempt);
    appendJobEvent(jobId, "attempt_timeout", { attempt: timedOutAttempt });

    updateJob(jobId, {
      status: "error",
      stage: "timed_out",
      error: `Scraping timeout (${Math.floor(ASYNC_ATTEMPT_TIMEOUT_MS / 1000)}s) for action: ${action}`,
      retryCount: 0
    });
    releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "async_action_timed_out");
  }, ASYNC_ATTEMPT_TIMEOUT_MS);

  pendingRequests.set(requestId, {
    timeoutId,
    jobId,
    action,
    startedAt: Date.now(),
    resolve: (result) => {
      clearTimeout(timeoutId);
      requestIndex.delete(requestId);
      schedulePersistRequestIndex();
      finalizeAsyncJobResult(jobId, result, attempt);
      releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "async_action_finished");
    }
  });

  connection.socket.send(JSON.stringify({
    method: "execute_action",
    params: { action: action, params: params },
    requestId
  }));
}

/** 发给插件并等待结果；超时也按结果返回，由调用方转成失败。 */
function requestExtension({ connection, action, params, requestId, limitMs }) {
  return new Promise((resolve) => {
    const timer = createAttemptTimer(limitMs, () => {
      pendingRequests.delete(requestId);
      traceBridgeEvent("action_timeout", { requestId, action });
      resolve({ data: [], errorCode: "BRIDGE_TIMEOUT", errorMessage: `Scraping timeout (${Math.floor(limitMs / 1000)}s) for action: ${action}` });
    });
    pendingRequests.set(requestId, {
      action,
      timer,
      startedAt: Date.now(),
      resolve: (result) => { timer.stop(); resolve(result); }
    });
    connection.socket.send(JSON.stringify({ method: "execute_action", params: { action, params }, requestId }));
  });
}

/** 批量任务里的单个目标。 */
async function runBatchItem(jobId, index, { action, params }, slot) {
  const requestId = `svc-${Date.now()}-${requestIdCounter++}`;
  const connection = await traceExtensionConnection(action, requestId);
  if (!connection.connected) return { status: "failed", errorCode: "CONNECTION_LOST", errorMessage: extensionConnectionError(connection) };
  const bridgeBrowserSessionId = retainBridgeOwnedBrowser(connection.launch?.bridgeBrowserSessionId, connection.browser);
  traceBridgeEvent("action_dispatched", { action, requestId, jobId, index });
  try {
    const result = normalizeActionResult(await requestExtension({
      connection, action, requestId,
      params: { ...params, windowSlot: slot, collectLimitMs: JOB_COLLECT_LIMIT_MS },
      limitMs: JOB_COLLECT_LIMIT_MS + RESULT_GRACE_MS
    }));
    const historyPath = isHardActionResultFailure(result) ? "" : await keepHistory(action, params, result);
    return { ...toBatchItemResult(result), ...(historyPath ? { historyPath } : {}) };
  } finally {
    releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "batch_item_finished");
  }
}

async function runBatchJob(jobId, { items, concurrency }, savePath, targetWarning) {
  const { results, stopCode } = await runBatch({
    items,
    concurrency,
    runItem: (item, slot) => runBatchItem(jobId, items.indexOf(item), item, slot),
    isWaitingUser: () => Boolean(findUserAction(pendingRequests.values())),
    onUpdate: (current) => {
      const done = current.filter((item) => item.status !== "skipped").length;
      // 每完成一个就写文件，中途退出时已完成的部分仍在。
      enqueueWrite(() => writeBatchFile(savePath, current), `write_batch:${jobId}`);
      updateJob(jobId, { stage: `batch ${done}/${items.length}`, progress: Math.round(done / items.length * 100) });
    }
  });
  const meta = batchMeta({ results, stopCode });
  traceBridgeEvent(stopCode ? "batch_stopped" : "batch_finished", { jobId, ok: meta.ok, partial: meta.partial, failed: meta.failed, skipped: meta.skipped, code: stopCode || undefined });
  let writeError = "";
  // 排在前面的写入之后，最后留下的一定是完整结果。
  await enqueueWrite(
    () => writeBatchFile(savePath, results).catch((error) => { writeError = error.message; }),
    `write_batch:${jobId}`
  );
  updateJob(jobId, { status: "completed", stage: "completed", data: results, meta, savePath: writeError ? "" : savePath, saveWarning: writeError || targetWarning, completedAt: Date.now() });
}

async function writeBatchFile(savePath, results) {
  await fs.promises.mkdir(path.dirname(savePath), { recursive: true });
  await writeFileAtomicAsync(savePath, JSON.stringify(results, null, 2));
}

function startBatchJob(payload) {
  const { tool, items, concurrency, save_dir: saveDir } = payload;
  if (!Array.isArray(items) || !items.length || items.some((item) => !item?.action || !item.params)) throw new Error("items 无效");
  const jobId = `job-${Date.now()}-${requestIdCounter++}`;
  const { savePath, warning: saveWarning } = resolveResultTarget({ saveDir, dataDir: JOBS_DIR, fileName: `batch_${toSafeFileName(tool)}_${jobId}_results.json` });
  asyncJobs.set(jobId, {
    status: "running", stage: `batch 0/${items.length}`, action: "batch_collect", query: tool, startTime: Date.now(), createdAt: Date.now(),
    retryCount: 0, attempt: 1, lastUpdateAt: Date.now(), anticipatedSavePath: savePath, saveWarning, events: []
  });
  schedulePersistAsyncJobs();
  appendJobEvent(jobId, "job_created", { action: "batch_collect", tool, items: items.length, concurrency });
  runBatchJob(jobId, { items, concurrency }, savePath, saveWarning).catch((error) => {
    updateJob(jobId, { status: "error", stage: "batch_failed", error: error.message });
  });
  return { jobId, savePath };
}

async function dispatchScheduledTaskToExtension(task, run) {
  const action = String(task.triggerAction || "start_flywheel_task");
  const connection = await ensureExtensionConnection(action);
  if (!connection.connected) {
    const error = new Error(extensionConnectionError(connection));
    error.code = "EXTENSION_DISCONNECTED";
    throw error;
  }

  const bridgeBrowserSessionId = retainBridgeOwnedBrowser(
    connection.launch?.bridgeBrowserSessionId,
    connection.browser
  );
  const requestId = `scheduled-${Date.now()}-${requestIdCounter++}`;
  const payload = run?.payload || { action, params: {} };
  const params = payload.params && typeof payload.params === "object" ? payload.params : {};
  lastDispatchedRequestId = requestId;
  traceBridgeEvent("scheduled_trigger_sent", {
    action,
    requestId,
    taskRef: task.taskRef,
    triggerId: run.triggerId
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      pendingRequests.delete(requestId);
      releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "scheduled_trigger_finished");
      callback(value);
    };
    const timeoutId = setTimeout(() => {
      const error = new Error(`Scheduled trigger acknowledgement timed out after ${Math.floor(SCHEDULED_TRIGGER_TIMEOUT_MS / 1000)}s`);
      error.code = "TRIGGER_ACK_TIMEOUT";
      traceBridgeEvent("scheduled_trigger_timeout", { requestId, taskRef: task.taskRef });
      finish(reject, error);
    }, SCHEDULED_TRIGGER_TIMEOUT_MS);
    timeoutId.unref?.();

    pendingRequests.set(requestId, {
      timeoutId,
      action,
      startedAt: Date.now(),
      resolve: (result) => {
        const actionResult = normalizeActionResult(result);
        const resultData = actionResult.data;
        const businessError = resultData && typeof resultData === "object" && !Array.isArray(resultData)
          ? resultData.error
          : "";
        if (isHardActionResultFailure(actionResult) || businessError || resultData?.accepted === false) {
          const error = new Error(
            actionResult.errorMessage || actionResult.errorCode || businessError || "Extension rejected scheduled trigger"
          );
          error.code = actionResult.errorCode || "TRIGGER_REJECTED";
          traceBridgeEvent("scheduled_trigger_rejected", {
            requestId,
            taskRef: task.taskRef,
            errorCode: error.code
          });
          finish(reject, error);
          return;
        }

        traceBridgeEvent("scheduled_trigger_acknowledged", {
          requestId,
          taskRef: task.taskRef,
          triggerId: run.triggerId
        });
        finish(resolve, {
          requestId,
          accepted: true,
          browser: connection.browser || "",
          meta: actionResult.meta || null
        });
      }
    });

    try {
      if (!connection.socket || connection.socket.readyState !== 1) {
        const error = new Error("Extension socket is not open");
        error.code = "EXTENSION_SOCKET_NOT_OPEN";
        throw error;
      }
      connection.socket.send(JSON.stringify({
        method: "execute_action",
        params: { action, params },
        requestId
      }));
    } catch (error) {
      clearTimeout(timeoutId);
      finish(reject, error);
    }
  });
}

function initializeScheduledTaskRuntime() {
  try {
    scheduledTaskStore = new ScheduledTaskStore({
      filePath: SCHEDULED_TASKS_STORE_PATH,
      maxRuns: SCHEDULED_MAX_RUNS_PER_TASK
    });
  } catch (error) {
    console.error(`Failed to load scheduled task store: ${error.message}`);
    try {
      if (fs.existsSync(SCHEDULED_TASKS_STORE_PATH)) {
        const backupPath = `${SCHEDULED_TASKS_STORE_PATH}.corrupt-${Date.now()}`;
        fs.renameSync(SCHEDULED_TASKS_STORE_PATH, backupPath);
        console.error(`Corrupted scheduled task file moved to: ${backupPath}`);
      }
    } catch (backupError) {
      console.error(`Failed to back up scheduled task store: ${backupError.message}`);
    }
    scheduledTaskStore = new ScheduledTaskStore({
      filePath: SCHEDULED_TASKS_STORE_PATH,
      maxRuns: SCHEDULED_MAX_RUNS_PER_TASK
    });
  }

  scheduledTaskScheduler = new ScheduledTaskScheduler({
    store: scheduledTaskStore,
    dispatchTask: dispatchScheduledTaskToExtension,
    misfireGraceMs: SCHEDULED_MISFIRE_GRACE_MS,
    onError: (error) => console.error(`Scheduled task scheduler failed: ${error.message}`)
  });
  scheduledTaskScheduler.start();
  console.log(`♻️ Restored scheduled flywheel tasks: ${scheduledTaskStore.list().length}`);
}

/** 正在执行的任务数。上次运行遗留的任务不算，它们不受本次关闭影响。 */
function countActiveTasks() {
  const jobs = [...asyncJobs.values()].filter((job) => job?.status === "running" && Number(job.startTime) >= SERVICE_STARTED_AT);
  const scheduled = [...pendingRequests.keys()].filter((requestId) => requestId.startsWith("scheduled-"));
  return jobs.length + scheduled.length + activeCollections.size;
}

function gracefulShutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`🛑 Service shutting down: ${reason}`);

  for (const [_requestId, pending] of pendingRequests) {
    clearTimeout(pending.timeoutId);
    pending.resolve({ error: "Service is shutting down" });
  }
  pendingRequests.clear();
  saveAsyncJobsToDiskNow();
  saveRequestIndexToDiskNow();
  if (persistJobsTimer) {
    clearTimeout(persistJobsTimer);
    persistJobsTimer = null;
  }
  if (persistRequestIndexTimer) {
    clearTimeout(persistRequestIndexTimer);
    persistRequestIndexTimer = null;
  }
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  scheduledTaskScheduler?.stop();

  try {
    if (extensionSocket && extensionSocket.readyState === 1) {
      extensionSocket.close(1001, "service_shutdown");
    }
  } catch (_e) {}

  try {
    wss.close(() => {
      server.close(() => process.exit(0));
    });
  } catch (_e) {
    try {
      server.close(() => process.exit(0));
    } catch (__e) {
      process.exit(0);
    }
  }
}

// --- WebSocket Server (与插件通信) ---
wss = new WebSocketServer({
  port: WS_PORT,
  host: "127.0.0.1",
  verifyClient: ({ req }) => {
    const allowed = allowedExtensionOrigins();
    if (isExtensionRequest(req, allowed)) return true;
    const origin = requestOrigin(req);
    // 被拒的扩展会不断重连，同一个只记一次。
    if (origin.startsWith("chrome-extension://") && !allowed.has(origin) && origin !== rejectedExtensionOrigin) {
      rejectedExtensionOrigin = origin;
      traceBridgeEvent("extension_origin_rejected", { origin });
    }
    return false;
  }
});

wss.on("connection", (ws, request) => {
  rejectedExtensionOrigin = "";
  const browser = detectBrowserFromUserAgent(request?.headers?.["user-agent"]);
  const connectionId = `connection-${Date.now()}-${extensionConnectionCounter++}`;
  const connection = { id: connectionId, socket: ws, browser, connectedAt: Date.now(), installationId: "" };
  extensionConnections.set(connectionId, connection);
  if (browser) persistLastBrowserConnection(browser);
  console.log(`✅ Browser extension connected to Service Layer${browser ? ` (${browser})` : ""}`);
  extensionSocket = ws;
  lastExtensionConnectedAt = Date.now();
  traceBridgeEvent("extension_connected", { browser, connectionId, clientCount: wss.clients.size });

  ws.on("message", (message) => {
    try {
      const parsed = JSON.parse(message);
      const handshakeMethods = new Set(["gecho_extension_handshake", "extension_handshake", "handshake"]);
      if (handshakeMethods.has(parsed.method)) {
        const identity = parsed.params && typeof parsed.params === "object" ? parsed.params : parsed;
        const extensionId = String(identity.extensionId || "").trim();
        if (extensionId && !allowedExtensionOrigins().has(`chrome-extension://${extensionId}`)) {
          traceBridgeEvent("extension_handshake_rejected", { browser, extensionId });
          ws.close(1008, "unexpected_extension_id");
          return;
        }
        const handshakeBrowser = normalizeBrowserName(identity.browser) || browser;
        if (handshakeBrowser) {
          persistLastBrowserConnection(handshakeBrowser, {
            profileId: identity.profileId || identity.profileDirectory,
            profileDisplayName: identity.profileDisplayName,
            installationId: identity.installationId || identity.profileInstallationId,
            extensionVersion: identity.extensionVersion || identity.version
          });
        }
        ws.extensionIdentity = {
          extensionId: extensionId || GECHO_EXTENSION_ID,
          extensionVersion: String(identity.extensionVersion || identity.version || "").slice(0, 80),
          profileId: normalizeProfileId(identity.profileId || identity.profileDirectory),
          installationId: String(identity.installationId || identity.profileInstallationId || "").slice(0, 160)
        };
        connection.browser = handshakeBrowser;
        connection.installationId = ws.extensionIdentity.installationId;
        traceBridgeEvent("extension_handshake", { browser: handshakeBrowser, profileId: ws.extensionIdentity.profileId });
        return;
      }
      if (parsed.method === "action_progress" && parsed.requestId) {
        traceBridgeEvent("extension_progress", { requestId: parsed.requestId });
        const pending = pendingRequests.get(parsed.requestId);
        if (!pending) {
          console.warn(`WARN action_progress requestId not found: ${parsed.requestId}`);
        }
        if (pending) {
          pending.userAction = toUserAction(parsed, pending.action);
          // 等用户处理的时间不算采集超时。
          if (pending.userAction) pending.timer?.pause();
          else pending.timer?.resume();
          traceBridgeEvent("user_action", { requestId: parsed.requestId, action: pending.action, reason: pending.userAction?.reason || "resumed" });
        }
        let jobIdForProgress = pending?.jobId || "";
        if (!jobIdForProgress) {
          const parsedRef = resolveJobRefByRequestId(parsed.requestId);
          jobIdForProgress = parsedRef.jobId;
        }
        if (jobIdForProgress) {
          updateJob(jobIdForProgress, {
            stage: "extension_processing",
            lastProgressAt: Date.now(),
            progress: parsed.progress
          });
          appendJobEvent(jobIdForProgress, "progress", { progress: parsed.progress ?? null });
        }
      }
      if (parsed.method === "action_result" && parsed.requestId) {
        console.log(`📩 Received result from extension (ID: ${parsed.requestId})`);
        const actionResult = createActionResultEnvelope(parsed);
        const pending = pendingRequests.get(parsed.requestId);
        const resultCount = Array.isArray(actionResult.data) ? actionResult.data.length : undefined;
        traceBridgeEvent("extension_result", {
          requestId: parsed.requestId,
          matched: Boolean(pending),
          elapsedMs: pending?.startedAt ? Date.now() - pending.startedAt : undefined,
          count: resultCount,
          outcome: actionResult.meta?.status === "partial" ? "partial" :
            isHardActionResultFailure(actionResult) ? "failed" : resultCount === 0 ? "empty" : "received"
        });
        // Legacy extensions treat every inbound frame as a new command.
        const acknowledge = (status) => {
          traceBridgeEvent("result_routing", { requestId: parsed.requestId, status });
          if (parsed.diagnosticAck !== true || ws.readyState !== 1) return;
          try {
            ws.send(JSON.stringify({ method: "diagnostic_ack", requestId: parsed.requestId, status }));
          } catch {
            traceBridgeEvent("ack_failed", { requestId: parsed.requestId });
          }
        };
        if (pending) {
          resolveActionResultByRequestId(parsed.requestId, actionResult, "with explicit requestId");
          acknowledge("received");
        } else {
          const recovered = resolveActionResultByRequestId(parsed.requestId, actionResult, "missed pending");
          acknowledge(recovered ? "recovered" : "unmatched");
          if (recovered) return;
          const keys = Array.from(pendingRequests.keys());
          console.warn(`WARN action_result requestId not found in pendingRequests: ${parsed.requestId}`);
          console.warn(`WARN pendingRequests.size=${pendingRequests.size}, sampleKeys=${JSON.stringify(keys.slice(0, 10))}`);
        }
      }
      if (parsed.method === "action_result" && !parsed.requestId) {
        const recoveredRequestId = resolveMissingActionResultRequestId(parsed);
        if (recoveredRequestId) {
          console.warn(`WARN action_result missing requestId; recovered as: ${recoveredRequestId}`);
          const recovered = resolveActionResultByRequestId(
            recoveredRequestId,
            createActionResultEnvelope(parsed),
            "missing requestId"
          );
          if (!recovered) {
            console.warn(`WARN action_result missing requestId recovery target was stale: ${recoveredRequestId}`);
          }
        } else {
          const keys = Array.from(pendingRequests.keys());
          console.warn(
            `WARN action_result missing requestId and cannot recover (pendingRequests.size=${keys.length})`
          );
        }
      }
    } catch (e) {
      console.error("Error parsing extension message:", e);
    }
  });

  ws.on("close", () => {
    console.log("❌ Browser extension disconnected");
    extensionConnections.delete(connectionId);
    traceBridgeEvent("extension_disconnected", { browser: connection.browser, connectionId, clientCount: wss.clients.size });
    if (extensionSocket === ws) extensionSocket = null;
  });

  ws.on("error", (error) => {
    traceBridgeEvent("extension_socket_error", { message: error.message });
    console.warn(`Browser extension WebSocket error: ${error.message}`);
  });
});

loadAsyncJobsFromDisk();
failInterruptedBatches();
loadRequestIndexFromDisk();
checkJobsStoreWritable();
initializeScheduledTaskRuntime();
runJobCleanup();
cleanupTimer = setInterval(runJobCleanup, CLEANUP_INTERVAL_MS);

wss.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`❌ WS Port ${WS_PORT} is in use!`);
    process.exit(1);
  } else {
    console.error("WS Error:", err);
  }
});

function applyOnboardingLogo(html) {
  const logo = `<img class="brand-logo" src="${GECHO_LOGO_DATA_URI}" width="78" height="22" alt="Gecho" style="display:block;width:78px;height:22px">`;
  return html.replace('<span class="mark"><i></i><i></i></span><span>Gecho</span>', logo);
}

function applyOnboardingFooter(html) {
  const aboutUrl = escapeHtml(GECHO_ABOUT_URL || "https://www.gecho.ai/about/");
  const websiteUrl = escapeHtml(GECHO_WEBSITE_URL || "https://gecho.ai/");
  const footer = `<section class="privacy-strip" aria-label="隐私说明"><div class="privacy-icon">✓</div><div><strong>隐私优先，你的浏览器由你掌控</strong><span>Gecho 通过本地 Bridge 连接你的浏览器，绝不读取或保存账号密码；浏览器数据仅在你授权的任务范围内处理。</span></div></section><footer class="site-footer"><div class="footer-brand"><strong>Gecho</strong><small>© 2026 Gecho</small></div><div class="footer-links"><a class="text-link" href="${aboutUrl}" target="_blank" rel="noopener">关于 Gecho</a><a class="text-link" href="${websiteUrl}" target="_blank" rel="noopener">官网</a><span>隐私政策</span></div></footer>`;
  return html.replace("</footer></main><script>", `</footer>${footer}</main><script>`);
}

function applyOnboardingStateCopy(html, locale) {
  const english = locale === "en";
  const copy = english ? {
    readyNav: "Browser connected",
    waitingNav: "Waiting for extension",
    notDetectedMarker: "not detected",
    eyebrowReady: "Task running · Browser connected",
    eyebrowWaiting: "Action required · Connect your browser",
    eyebrowNotDetected: "Extension not detected · Check your browser",
    eyebrowStarting: "First use · Connecting your browser",
    kickerReady: "Current task is running",
    kickerWaiting: "Current task is waiting for you",
    kickerNotDetected: "Current task is waiting for the extension",
    kickerStarting: "Current task is being prepared",
    noteReady: "The extension is connected. Keep this browser window open while Bridge continues your task.",
    noteWaiting: "The Gecho extension must be installed and enabled before the task can start. Keep this page open after installation and Bridge will continue automatically.",
    noteNotDetected: "The extension was not detected. Confirm it is installed, enabled, and signed in, then click Check connection again.",
    noteStarting: "Bridge is starting the browser and checking the extension. Keep this page open.",
    titleReady: "Your task is continuing",
    titleWaiting: "Install the extension to continue",
    titleNotDetected: "Connect the extension to continue",
    titleStarting: "Your task will continue after connection",
    leadReady: "The extension is connected. Bridge is running the current task in your browser.",
    leadWaiting: "Install and enable the extension in the official store. Bridge will resume the current task automatically.",
    leadNotDetected: "Check that the extension is installed, enabled, and signed in with this browser Profile, then recheck the connection.",
    leadStarting: "Bridge is preparing the browser environment. The current task will resume when the extension connects.",
    extensionTitleReady: "Extension connected",
    extensionTitleWaiting: "Install and connect the extension",
    extensionTitleNotDetected: "Check the extension connection",
    extensionTitleStarting: "Waiting for the extension",
    extensionCopyReady: "Connection confirmed. Bridge is continuing the current task.",
    extensionCopyWaiting: "Click Install above, then confirm the installation and enable the extension.",
    extensionCopyNotDetected: "Confirm the extension is installed, enabled, and signed in, then click Check connection again.",
    extensionCopyStarting: "Bridge is checking the Gecho extension. No repeated action is needed yet.",
    taskTitleReady: "Run the current task",
    taskTitleWaiting: "Waiting to continue",
    taskTitleNotDetected: "Waiting for the connection",
    taskTitleStarting: "Waiting to start"
  } : {
    readyNav: "浏览器已连接",
    waitingNav: "等待扩展",
    notDetectedMarker: "未检测到扩展",
    eyebrowReady: "任务执行中 · 浏览器已连接",
    eyebrowWaiting: "需要操作 · 请完成浏览器连接",
    eyebrowNotDetected: "未检测到扩展 · 请检查浏览器",
    eyebrowStarting: "首次使用 · 正在连接浏览器",
    kickerReady: "当前任务正在执行",
    kickerWaiting: "当前任务等待你的操作",
    kickerNotDetected: "当前任务等待扩展连接",
    kickerStarting: "当前任务正在准备",
    noteReady: "扩展已连接。请保持浏览器窗口打开，Bridge 正在继续当前任务。",
    noteWaiting: "必须安装并启用 Gecho 扩展，任务才能开始。完成后请保持此页面打开，Bridge 会自动继续。",
    noteNotDetected: "未检测到扩展。请确认扩展已安装、启用并登录，然后点击“重新检测连接”。",
    noteStarting: "Bridge 正在启动浏览器并检测扩展，请保持此页面打开。",
    titleReady: "任务正在继续",
    titleWaiting: "安装扩展后，任务将自动继续",
    titleNotDetected: "连接扩展后，任务将自动继续",
    titleStarting: "连接完成后，任务将自动继续",
    leadReady: "扩展已连接，Bridge 正在浏览器中执行当前任务。",
    leadWaiting: "请在官方商店完成安装并启用扩展，Bridge 会自动恢复当前任务。",
    leadNotDetected: "请确认当前浏览器 Profile 中的扩展已安装、启用并登录，然后重新检测连接。",
    leadStarting: "Bridge 正在准备浏览器环境，扩展连接后会自动恢复当前任务。",
    extensionTitleReady: "扩展已连接",
    extensionTitleWaiting: "安装并连接扩展",
    extensionTitleNotDetected: "检查扩展连接",
    extensionTitleStarting: "等待扩展连接",
    extensionCopyReady: "连接已确认，Bridge 正在继续当前任务。",
    extensionCopyWaiting: "点击上方安装按钮，在官方商店确认安装并启用扩展。",
    extensionCopyNotDetected: "请确认扩展已安装、启用并登录，然后点击“重新检测连接”。",
    extensionCopyStarting: "Bridge 正在检测 Gecho 扩展，暂时无需重复操作。",
    taskTitleReady: "执行当前任务",
    taskTitleWaiting: "等待任务继续",
    taskTitleNotDetected: "等待连接完成",
    taskTitleStarting: "等待任务开始"
  };
  const extensionTitle = english ? "Install and connect the extension" : "安装并连接扩展";
  const extensionCopy = english ? "Click Install above, then confirm “Add to Chrome” in the official store." : "点击上方安装按钮，在官方商店确认“添加至 Chrome”。";
  const taskTitle = english ? "Continue the current task" : "继续当前任务";
  const withIds = html
    .replace('<div class="eyebrow">', '<div class="eyebrow" id="eyebrow">')
    .replace('<div class="card-kicker">', '<div class="card-kicker" id="card-kicker">')
    .replace('<h2 class="section-title">', '<h2 class="section-title" id="readiness-title">')
    .replace('<p class="section-lead">', '<p class="section-lead" id="readiness-lead">')
    .replace(`<h3 class="step-title">${extensionTitle}</h3>`, `<h3 class="step-title" id="extension-title">${extensionTitle}</h3>`)
    .replace(`<p class="step-copy">${extensionCopy}</p>`, `<p class="step-copy" id="extension-copy">${extensionCopy}</p>`)
    .replace(`<h3 class="step-title">${taskTitle}</h3>`, `<h3 class="step-title" id="task-title">${taskTitle}</h3>`);
  const stateScript = `<script>(function(){const copy=${JSON.stringify(copy)};function sync(){const nav=document.getElementById('nav-status')?.textContent||'';const status=document.getElementById('status')?.textContent||'';const ready=nav===copy.readyNav;const waiting=nav===copy.waitingNav;const notDetected=waiting&&status.toLowerCase().includes(copy.notDetectedMarker.toLowerCase());const key=ready?'Ready':notDetected?'NotDetected':waiting?'Waiting':'Starting';const suffix=key==='Ready'?'Ready':key==='NotDetected'?'NotDetected':key==='Waiting'?'Waiting':'Starting';const set=(id,value)=>{const el=document.getElementById(id);if(el)el.textContent=value};set('eyebrow',copy['eyebrow'+suffix]);set('card-kicker',copy['kicker'+suffix]);set('task-note',copy['note'+suffix]);set('readiness-title',copy['title'+suffix]);set('readiness-lead',copy['lead'+suffix]);set('extension-title',copy['extensionTitle'+suffix]);set('extension-copy',copy['extensionCopy'+suffix]);set('task-title',copy['taskTitle'+suffix])}sync();setInterval(sync,500)})();</script>`;
  return withIds.replace("</body>", `${stateScript}</body>`);
}

function getOnboardingLocale(acceptLanguage) {
  return /^zh(?:[-_,;]|$)/i.test(String(acceptLanguage || "").trim()) ? "zh" : "en";
}

const ONBOARDING_STATUS_MESSAGES = {
  zh: {
    idle: "正在检查浏览器环境…",
    browser_starting: "正在启动浏览器，准备连接…",
    waiting_user_install_or_enable: "必须安装并启用 Gecho 扩展，任务才能开始。",
    ready: "扩展已连接，正在继续任务。",
    extension_not_connected: "未检测到 Gecho 扩展，请安装、启用并登录。"
  },
  en: {
    idle: "Checking your browser environment…",
    browser_starting: "Starting the browser and preparing the connection…",
    waiting_user_install_or_enable: "The Gecho extension is required before a task can start.",
    ready: "Extension connected. Continuing your task.",
    extension_not_connected: "Gecho extension not detected. Install, enable, and sign in to continue."
  }
};

function applyOnboardingCopy(html) {
  const replacements = {
    "首次使用 · 浏览器连接": "首次使用 · 必须完成浏览器连接",
    "安装 Gecho 扩展后，AI 将在你已登录的浏览器环境中完成检索、采集与分析。当前任务会自动继续，无需回到 Trae 再次执行。": "Gecho 扩展是执行任务的必要组件。未安装并启用扩展，任务无法开始。点击下方按钮安装，完成后 Bridge 会自动检测并继续。",
    "当前正在准备": "当前任务等待扩展连接",
    "正在检测 Gecho 扩展…": "正在检查浏览器环境…",
    "请在当前浏览器完成安装，连接成功后会自动继续。": "必须安装并启用 Gecho 扩展，任务才能开始。完成后请保持此页面打开，Bridge 会自动继续。",
    "请使用安装扩展的同一个浏览器 Profile；如需登录平台，请先在浏览器中完成。": "未安装、未启用或未登录 Gecho 扩展，任务无法开始。请使用同一个浏览器 Profile 完成安装和登录。"
  };
  return Object.entries(replacements)
    .sort((a, b) => b[0].length - a[0].length)
    .reduce((result, [source, target]) => result.split(source).join(target), html);
}

function applyOnboardingLocale(html, locale) {
  if (locale !== "en") return html;
  const replacements = {
    'lang="zh-CN"': 'lang="en"',
    "首次使用 · 必须完成浏览器连接": "First use · Browser connection required",
    "Gecho 扩展是执行任务的必要组件。未安装并启用扩展，任务无法开始。点击下方按钮安装，完成后 Bridge 会自动检测并继续。": "The Gecho extension is required to run tasks. Without it installed and enabled, a task cannot start. Click Install below and Bridge will detect it and continue automatically.",
    "安装 Gecho 扩展": "Install Gecho extension",
    "当前任务等待扩展连接": "Current task waiting for extension",
    "必须安装并启用 Gecho 扩展，任务才能开始。完成后请保持此页面打开，Bridge 会自动继续。": "The Gecho extension must be installed and enabled before the task can start. Keep this page open after installation and Bridge will continue automatically.",
    "未安装、未启用或未登录 Gecho 扩展，任务无法开始。请使用同一个浏览器 Profile 完成安装和登录。": "The task cannot start until the Gecho extension is installed, enabled, and signed in. Use the same browser Profile to install and sign in.",
    "正在检查浏览器环境…": "Checking your browser environment…",
    "正在启动浏览器，准备连接…": "Starting the browser and preparing the connection…",
    "必须安装并启用 Gecho 扩展，任务才能开始。": "The Gecho extension is required before a task can start.",
    "未检测到 Gecho 扩展，请安装、启用并登录。": "Gecho extension not detected. Install, enable, and sign in to continue.",
    "扩展已连接，正在继续任务。": "Extension connected. Continuing your task.",
    "Gecho · 浏览器准备中心": "Gecho · Browser Setup",
    "首次使用 · 浏览器连接": "First use · Browser connection",
    "让 AI 在你的<em>真实浏览器</em>中完成任务": "Let AI work in your <em>real browser</em>",
    "安装 Gecho 扩展后，AI 将在你已登录的浏览器环境中完成检索、采集与分析。当前任务会自动继续，无需回到 Trae 再次执行。": "Install the Gecho extension and AI can search, collect, and analyze data in your signed-in browser. Your current task will continue automatically.",
    "重新检测连接": "Check connection again",
    "浏览器准备中": "Preparing browser",
    "当前正在准备": "Preparing now",
    "浏览器自动化任务": "Browser automation task",
    "正在检测 Gecho 扩展…": "Detecting the Gecho extension…",
    "请在当前浏览器完成安装，连接成功后会自动继续。": "Finish the installation in this browser and the task will continue automatically.",
    "请使用安装扩展的同一个浏览器 Profile；如需登录平台，请先在浏览器中完成。": "Use the same browser Profile where the extension is installed. Sign in to the platform in the browser if needed.",
    "准备好后，任务将自动继续": "Your task will continue automatically",
    "无需手动复制链接或重新发起请求，Bridge 会在扩展连接后完成后续步骤。": "No need to copy links or start over. Bridge will finish the remaining steps after the extension connects.",
    "步骤 01": "STEP 01",
    "步骤 02": "STEP 02",
    "步骤 03": "STEP 03",
    "启动正确的浏览器": "Start the right browser",
    "正在识别 Chrome 或 Edge。": "Detecting Chrome or Edge.",
    "安装并连接扩展": "Install and connect the extension",
    "点击上方安装按钮，在官方商店确认“添加至 Chrome”。": "Click Install above, then confirm “Add to Chrome” in the official store.",
    "继续当前任务": "Continue the current task",
    "扩展就绪后自动打开任务页面并执行。": "The extension will open the task page and run it when ready.",
    "Gecho 如何帮助你工作": "How Gecho helps you work",
    "连接的是你的浏览器环境，因此可以在保留登录状态与人工控制的前提下执行任务。": "Gecho works in your browser environment, preserving your sign-in and keeping you in control.",
    "01 / 浏览器上下文": "01 / BROWSER CONTEXT",
    "保留登录状态": "Keep your sign-in",
    "在你自己的 Chrome 或 Edge Profile 中执行，避免重复登录与环境丢失。": "Run in your own Chrome or Edge Profile without repeated sign-ins or lost context.",
    "02 / 自动恢复": "02 / AUTOMATIC RECOVERY",
    "任务不中断": "Keep tasks moving",
    "首次安装完成后，等待中的任务会自动恢复，无需回到对话重新发起。": "After installation, waiting tasks resume automatically without starting over in the chat.",
    "03 / 始终可控": "03 / ALWAYS IN CONTROL",
    "需要时人工接管": "Take over when needed",
    "登录、验证码或平台验证仍由你在浏览器中确认，过程清晰可见。": "You confirm sign-ins, CAPTCHAs, and platform checks in the browser, with every step visible.",
    "需要进一步了解 Gecho？": "Want to learn more about Gecho?",
    "可访问官网了解产品与支持信息；连接问题也可在此页重新检测。": "Visit the website for product and support information, or check the connection again here.",
    "访问官网": "Visit website",
    "使用教程": "User guide",
    "隐私优先，你的浏览器由你掌控": "Privacy first — your browser stays under your control",
    "Gecho 通过本地 Bridge 连接你的浏览器，绝不读取或保存账号密码；浏览器数据仅在你授权的任务范围内处理。": "Gecho connects to your browser through a local Bridge. We never read or store your account passwords, and browser data is handled only within the tasks you authorize.",
    "关于 Gecho": "About Gecho",
    "官网": "Website",
    "隐私政策": "Privacy Policy",
    "TikTok 搜索任务": "TikTok search task",
    "TikTok 视频搜索任务": "TikTok video search task",
    "Amazon 搜索任务": "Amazon search task",
    "X 搜索任务": "X search task",
    "平台搜索任务": "Platform search task",
    "浏览器已连接": "Browser connected",
    "等待扩展": "Waiting for extension",
    "浏览器已<em>准备就绪</em>": "Browser is <em>ready</em>",
    "Gecho 扩展已连接。Bridge 正在打开任务页面并继续当前操作。": "Gecho extension connected. Bridge is opening the task page and continuing your task.",
    "连接已确认，当前任务将自动继续。": "Connection confirmed. Your current task will continue automatically.",
    "请在官方商店完成安装，并保持浏览器窗口打开。": "Finish the installation in the official store and keep this browser window open.",
    "Bridge 正在启动浏览器并检测扩展。": "Bridge is starting the browser and checking the extension.",
    "扩展已连接": "Extension connected",
    "正在打开任务页面并继续执行。": "Opening the task page and continuing.",
    "已选择 ": "Selected ",
    "，请使用此浏览器完成安装。": ", use this browser to complete the installation.",
    "已打开官方扩展商店，请确认安装。": "The official extension store is open. Confirm the installation.",
    "检测成功：扩展已连接。": "Connection successful: extension connected.",
    "暂未检测到扩展，请完成安装或确认扩展已启用。": "Extension not detected yet. Finish installation or make sure it is enabled.",
    "暂时无法连接 Bridge，请保持此页面打开后重试。": "Bridge is temporarily unavailable. Keep this page open and try again."
  };
  return Object.entries(replacements)
    .sort((a, b) => b[0].length - a[0].length)
    .reduce((result, [source, target]) => result.split(source).join(target), html);
}

// --- HTTP Server (供 Client 层调用) ---
const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const rejection = rejectLocalRequest(req);
  if (rejection) {
    return sendJson(res, { error: rejection }, 403);
  }
  applyScheduledApiCors(req, res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method === "GET" && req.url === ONBOARDING_PATH) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    const locale = getOnboardingLocale(req.headers["accept-language"]);
    return res.end(applyOnboardingStateCopy(applyOnboardingLocale(applyOnboardingCopy(applyOnboardingFooter(applyOnboardingLogo(renderOnboardingPage()))), locale), locale));
  }

  if (req.method === "GET" && req.url === "/onboarding/status") {
    const locale = getOnboardingLocale(req.headers["accept-language"]);
    const preferredBrowser = normalizeBrowserName(onboardingRuntime.browser) || getBrowserToLaunch();
    const connected = !!getOpenExtensionConnection(preferredBrowser);
    const stage = connected ? "ready" : onboardingRuntime.stage;
    const messages = ONBOARDING_STATUS_MESSAGES[locale];
    return res.end(JSON.stringify({
      stage,
      locale,
      browser: preferredBrowser || null,
      extensionConnected: connected,
      action: onboardingRuntime.action || null,
      storeUrl: getExtensionStoreUrl(preferredBrowser),
      websiteUrl: GECHO_WEBSITE_URL || null,
      tutorialUrl: GECHO_TUTORIAL_URL || null,
      onboardingAutoOpenedAt: onboardingRuntime.onboardingAutoOpenedAt || null,
      message: messages[stage] || "正在准备浏览器环境…",
      updatedAt: onboardingRuntime.updatedAt
    }));
  }

  if (req.method === "POST" && req.url === "/onboarding/open-store") {
    const browser = normalizeBrowserName(onboardingRuntime.browser) || getBrowserToLaunch();
    const url = getExtensionStoreUrl(browser);
    // 用户主动点击时不受自动打开冷却限制，确保按钮每次都有明确反馈。
    let result;
    try {
      const child = openExternalUrl(url, browser);
      child.unref();
      lastStoreOpenAt = Date.now();
      const state = loadOnboardingState();
      persistOnboardingState({ storeOpenedAt: lastStoreOpenAt, storeUrl: url, browser, storeOpenCount: Number(state.storeOpenCount || 0) + 1 });
      traceBridgeEvent("extension_store_opened_by_user", { browser, url });
      result = { opened: true, url };
    } catch (e) {
      result = { opened: false, reason: e.message, url };
    }
    return res.end(JSON.stringify({ success: !!result.url, ...result }));
  }

  if (req.method === "POST" && req.url === "/onboarding/recheck") {
    const browser = normalizeBrowserName(onboardingRuntime.browser) || getBrowserToLaunch();
    const connection = getOpenExtensionConnection(browser);
    if (connection) updateOnboardingRuntime({ stage: "ready", browser: connection.browser });
    return res.end(JSON.stringify({ extensionConnected: !!connection, browser, stage: connection ? "ready" : onboardingRuntime.stage }));
  }

  // 健康检查接口
  if (req.method === "GET" && req.url === "/ping") {
    return res.end(JSON.stringify({
      status: "ok",
      serviceProtocolVersion: SERVICE_PROTOCOL_VERSION,
      packageVersion: packageJson.version,
      pid: process.pid,
      cwd: process.cwd(),
      servicePath: __filename,
      startedAt: SERVICE_STARTED_AT,
      sourceMtimeMs: getServiceSourceMtimeMs(),
      dataDir: JOBS_DIR,
      extensionConnected: isExtensionConnected(),
      activeTasks: countActiveTasks(),
      userAction: findUserAction(pendingRequests.values()),
      lastConnectedBrowser: lastBrowserConnection?.browser || null,
      lastConnectedProfile: lastBrowserConnection?.profileId || null,
      extensionOnboarding: loadOnboardingState(),
      onboardingAutoOpen: {
        enabled: AUTO_OPEN_ONBOARDING_ON_FIRST_START,
        openedAt: loadOnboardingState().onboardingAutoOpenedAt || null
      },
      autoBrowserLaunch: {
        enabled: AUTO_LAUNCH_BROWSER,
        browser: getBrowserToLaunch() || null
      },
      scheduler: {
        total: scheduledTaskStore?.list().length || 0,
        enabled: scheduledTaskStore?.list().filter((task) => task.enabled).length || 0,
        nextRunAt: scheduledTaskScheduler?.getNextRunAt() || null,
        triggerAction: "start_flywheel_task"
      },
      bridgeTrace: bridgeTrace.slice(-30)
    }));
  }

  const requestUrl = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
  const scheduledPath = requestUrl.pathname;
  if (isScheduledPath(scheduledPath) && !requireScheduledApiAccess(req, res)) return;

  if (req.method === "GET" && scheduledPath === "/scheduled-jobs") {
    const jobs = scheduledTaskStore
      .list()
      .sort((a, b) => (Date.parse(a.nextRunAt || "") || Number.MAX_SAFE_INTEGER)
        - (Date.parse(b.nextRunAt || "") || Number.MAX_SAFE_INTEGER))
      .map(getPublicScheduledTask);
    return sendJson(res, { jobs });
  }

  const scheduledUpsertPath = scheduledPath.match(/^\/scheduled-jobs\/task-ref\/([^/]+)$/);
  if (req.method === "PUT" && scheduledUpsertPath) {
    try {
      const payload = await readJsonBody(req);
      const taskRef = decodeURIComponent(scheduledUpsertPath[1]);
      if (payload.taskRef !== undefined && String(payload.taskRef) !== taskRef) {
        return sendJson(res, { error: "taskRef in path and body must match" }, 400);
      }
      const result = scheduledTaskStore.upsert({ ...payload, taskRef });
      scheduledTaskScheduler.arm();
      return sendJson(res, {
        success: true,
        created: result.created,
        job: getPublicScheduledTask(result.job)
      }, result.created ? 201 : 200);
    } catch (error) {
      const statusCode = ["SCHEDULED_TASK_EXISTS", "SCHEDULED_TASK_ID_EXISTS"].includes(error.code) ? 409 : 400;
      return sendJson(res, { error: error.message, code: error.code || "INVALID_SCHEDULED_TASK" }, statusCode);
    }
  }

  if (req.method === "POST" && scheduledPath === "/scheduled-jobs") {
    try {
      const job = scheduledTaskStore.create(await readJsonBody(req));
      scheduledTaskScheduler.arm();
      return sendJson(res, { success: true, job: getPublicScheduledTask(job) }, 201);
    } catch (error) {
      const statusCode = ["SCHEDULED_TASK_EXISTS", "SCHEDULED_TASK_ID_EXISTS"].includes(error.code) ? 409 : 400;
      return sendJson(res, { error: error.message, code: error.code || "INVALID_SCHEDULED_TASK" }, statusCode);
    }
  }

  const scheduledRunsPath = scheduledPath.match(/^\/scheduled-jobs\/([^/]+)\/runs$/);
  if (req.method === "GET" && scheduledRunsPath) {
    const job = scheduledTaskStore.get(decodeURIComponent(scheduledRunsPath[1]));
    if (!job) return sendJson(res, { error: "Scheduled task not found" }, 404);
    return sendJson(res, { runs: Array.isArray(job.runs) ? job.runs.slice().reverse() : [] });
  }

  const scheduledRunNowPath = scheduledPath.match(/^\/scheduled-jobs\/([^/]+)\/run$/);
  if (req.method === "POST" && scheduledRunNowPath) {
    const id = decodeURIComponent(scheduledRunNowPath[1]);
    try {
      const result = await scheduledTaskScheduler.runNow(id);
      const failed = result?.run?.status === "failed";
      return sendJson(res, {
        success: !failed,
        job: getPublicScheduledTask(result.task),
        run: result.run
      }, failed ? 502 : 200);
    } catch (error) {
      const statusCode = error.code === "SCHEDULED_TASK_NOT_FOUND" ? 404
        : error.code === "SCHEDULED_TASK_RUNNING" ? 409
          : 400;
      return sendJson(res, { error: error.message, code: error.code || "SCHEDULED_RUN_FAILED" }, statusCode);
    }
  }

  const scheduledJobPath = scheduledPath.match(/^\/scheduled-jobs\/([^/]+)$/);
  if (req.method === "GET" && scheduledJobPath) {
    const job = scheduledTaskStore.get(decodeURIComponent(scheduledJobPath[1]));
    if (!job) return sendJson(res, { error: "Scheduled task not found" }, 404);
    return sendJson(res, getPublicScheduledTask(job));
  }

  if (req.method === "PATCH" && scheduledJobPath) {
    const id = decodeURIComponent(scheduledJobPath[1]);
    try {
      const job = scheduledTaskStore.update(id, await readJsonBody(req));
      if (!job) return sendJson(res, { error: "Scheduled task not found" }, 404);
      scheduledTaskScheduler.arm();
      return sendJson(res, { success: true, job: getPublicScheduledTask(job) });
    } catch (error) {
      const statusCode = error.code === "SCHEDULED_TASK_EXISTS" ? 409 : 400;
      return sendJson(res, { error: error.message, code: error.code || "INVALID_SCHEDULED_TASK" }, statusCode);
    }
  }

  if (req.method === "DELETE" && scheduledJobPath) {
    const id = decodeURIComponent(scheduledJobPath[1]);
    try {
      const removed = scheduledTaskStore.remove(id);
      if (!removed) return sendJson(res, { error: "Scheduled task not found" }, 404);
      scheduledTaskScheduler.arm();
      return sendJson(res, { success: true, id });
    } catch (error) {
      return sendJson(res, { error: error.message, code: "SCHEDULED_TASK_DELETE_FAILED" }, 500);
    }
  }

  // 各平台的采集结果和卡点统计，数据在插件本机，这里只转发。
  if (req.method === "GET" && req.url === "/collect-stats") {
    const connection = getOpenExtensionConnection();
    if (!connection) return sendJson(res, { error: "Browser extension is not connected" }, 503);
    const requestId = `stats-${Date.now()}-${requestIdCounter++}`;
    const result = await requestExtension({ connection, action: "get_collect_stats", params: {}, requestId, limitMs: STATS_TIMEOUT_MS });
    return result.errorCode ? sendJson(res, { error: result.errorMessage || result.errorCode }, 502) : sendJson(res, result.data);
  }

  if (req.method === "POST" && (req.url === "/shutdown" || req.url === "/shutdown?force=1")) {
    const activeTasks = countActiveTasks();
    if (activeTasks > 0 && req.url === "/shutdown") {
      return sendJson(res, { error: `Bridge is running ${activeTasks} task(s)`, errorCode: "BRIDGE_BUSY", activeTasks }, 409);
    }
    res.end(JSON.stringify({ status: "ok", message: "shutdown accepted" }));
    setTimeout(() => gracefulShutdown("remote_shutdown"), 20).unref?.();
    return;
  }

  // --- 新增异步任务查询接口 ---
  if (req.method === "GET" && req.url.startsWith("/async-status")) {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const jobId = url.searchParams.get("jobId");
      if (!jobId) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: "Job not found" }));
      }

      let job = asyncJobs.get(jobId);
      if (!job) {
        const diskJob = getJobFromDisk(jobId);
        if (diskJob) {
          console.log(`♻️ /async-status fallback hit disk for jobId=${jobId}`);
          asyncJobs.set(jobId, diskJob);
          job = diskJob;
        }
      }

      if (!job) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: "Job not found" }));
      }

      const hydratedJob = hydrateJobWithDataFromFile(job);
      return res.end(JSON.stringify(hydratedJob));
    } catch (e) {
      res.statusCode = 500;
      return res.end(JSON.stringify({ error: e.message }));
    }
  }

  // --- 新增异步任务启动接口 ---
  if (req.method === "POST" && req.url === "/async-action") {
    if (shuttingDown) {
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: "Service is shutting down" }));
    }

    try {
      const payload = await readJsonBody(req);
      const action = payload.action;
      
      if (!action) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: "Missing action" }));
      }
      if (action === "batch_collect") return res.end(JSON.stringify({ success: true, ...startBatchJob(payload) }));

      const jobId = `job-${Date.now()}-${requestIdCounter++}`;
      const connection = await traceExtensionConnection(action, jobId + ":a1");
      if (!connection.connected) {
        res.statusCode = 503;
        return res.end(JSON.stringify({ error: extensionConnectionError(connection) }));
      }

      console.log(`🚀 Dispatching ASYNC action: [${action}], jobId: ${jobId}`);
      const { action: _a, ...params } = payload;

      // 预先计算保存路径，以便立刻返回给客户端
      const { savePath: anticipatedSavePath, warning: saveWarning } = resolveResultTarget({ saveDir: payload.save_dir, dataDir: JOBS_DIR, fileName: resultFileName(action, params) });

      asyncJobs.set(jobId, {
        status: "running",
        stage: "queued",
        action,
        query: params.query || "",
        params,
        startTime: Date.now(),
        createdAt: Date.now(),
        retryCount: 0,
        attempt: 0,
        lastUpdateAt: Date.now(),
        anticipatedSavePath,
        saveWarning,
        events: []
      });
      schedulePersistAsyncJobs();
      appendJobEvent(jobId, "job_created", { action });

      runAsyncAttempt({ jobId, action, params, payload, attempt: 1 });

      return res.end(JSON.stringify({ success: true, jobId, savePath: anticipatedSavePath }));
    } catch (e) {
      return sendJson(res, { error: e.message }, BODY_ERROR_STATUS[e.code] || 500);
    }
  }

  if (req.method === "POST" && (req.url === "/search" || req.url === "/action")) {
    if (shuttingDown) {
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: "Service is shutting down" }));
    }

    let bridgeBrowserSessionId = "";
    const requestId = `svc-${Date.now()}-${requestIdCounter++}`;
    try {
      const payload = await readJsonBody(req);
      const action = payload.action;
      if (action && !STATUS_ACTIONS.has(action)) activeCollections.add(requestId);

      if (!action) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: "Missing action" }));
      }

      const connection = await traceExtensionConnection(action, requestId);
      if (!connection.connected) {
        res.statusCode = 503;
        return res.end(JSON.stringify({ error: extensionConnectionError(connection) }));
      }
      bridgeBrowserSessionId = retainBridgeOwnedBrowser(connection.launch?.bridgeBrowserSessionId, connection.browser);

      console.log(`🚀 Dispatching action: [${action}]`);
      lastDispatchedRequestId = requestId;
      traceBridgeEvent("action_dispatched", { action, requestId, async: false });
      // 通用透传逻辑：将 payload 中的所有参数（除去 action）作为 params 传给插件
      const { action: _a, ...params } = payload;
      const result = await requestExtension({ connection, action, params, requestId, limitMs: SYNC_ATTEMPT_TIMEOUT_MS });

      const actionResult = normalizeActionResult(result);
      const resultData = actionResult.data;
      const resultMetadata = getActionResultMetadata(actionResult);
      const businessError = resultData && typeof resultData === "object" && !Array.isArray(resultData)
        ? resultData.error
        : "";
      const hardFailure = isHardActionResultFailure(actionResult) || !!businessError;

      // 持久化存储
      let savePath = "";
      let saveWarning = "";
      // 失败时返回的错误说明不写文件，否则会覆盖上一次采到的数据。
      const historyPath = hardFailure ? "" : await keepHistory(action, params, actionResult);
      if (!hardFailure && Array.isArray(resultData) && resultData.length > 0) {
        // 保存失败也要把采到的数据返回。
        try {
          const target = resolveResultTarget({ saveDir: payload.save_dir, dataDir: JOBS_DIR, fileName: resultFileName(action, params) });
          fs.mkdirSync(path.dirname(target.savePath), { recursive: true });
          fs.writeFileSync(target.savePath, JSON.stringify(resultData, null, 2), "utf8");
          savePath = target.savePath;
          saveWarning = target.warning;
        } catch (e) {
          saveWarning = e.message;
        }
      }
      const response = {
        success: !hardFailure,
        data: resultData,
        ...resultMetadata,
        savePath,
        saveWarning,
        historyPath
      };
      if (hardFailure) {
        response.error = actionResult.errorMessage || actionResult.errorCode || businessError || "Bridge action failed";
      }
      res.end(JSON.stringify(response));
      releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "sync_action_finished");
    } catch (e) {
      releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "sync_action_failed");
      sendJson(res, { error: e.message }, BODY_ERROR_STATUS[e.code] || 500);
    } finally {
      activeCollections.delete(requestId);
    }
  } else {
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "Not found" }));
  }
});

// 先占到 WebSocket 端口再占 HTTP 端口：多个宿主同时启动时，否则可能各占一个端口后全部退出。
wss.once("listening", () => server.listen(HTTP_PORT, "127.0.0.1", () => {
  console.log(`🚀 TikTok Bridge Service Layer is running:`);
  console.log(`   - WebSocket (Extension): ws://127.0.0.1:${WS_PORT}`);
  console.log(`   - HTTP API (Client): http://127.0.0.1:${HTTP_PORT}`);

  // 等 HTTP 服务真正监听后再打开 onboarding，确保浏览器打开页面时不会遇到
  // 连接拒绝；状态写入成功后，后续 Agent 重复拉起 Bridge 不会再次打开。
  const startupOnboardingTimer = setTimeout(() => {
    try {
      const result = maybeOpenOnboardingOnFirstStart();
      if (result.opened) {
        console.log(`🧭 First-start onboarding opened in ${result.browser || "the selected browser"}`);
      } else if (result.reason !== "already_opened") {
        console.log(`ℹ️ First-start onboarding not opened: ${result.reason}`);
      }
    } catch (e) {
      console.warn(`Failed to open first-start onboarding: ${e.message}`);
    }
  }, 250);
  startupOnboardingTimer.unref?.();
}));

process.on("SIGTERM", () => gracefulShutdown("sigterm"));
process.on("SIGINT", () => gracefulShutdown("sigint"));
