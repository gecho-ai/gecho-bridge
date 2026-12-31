#!/usr/bin/env node

"use strict";

const path = require("node:path");
const { getDefaultDataDir } = require("./data-dir");
const { ensureServiceRunning, getServiceInfo, serviceUrl, stopService } = require("./src/service/lifecycle");
const { allowDevExtension } = require("./dev-extensions");
const {
  getStartupStatus,
  installStartup,
  uninstallStartup
} = require("./bridge-startup");

function expectedDataDir() {
  return path.resolve(process.env.GECHO_DATA_DIR || getDefaultDataDir());
}

async function startService() {
  const { status, info } = await ensureServiceRunning();
  return { status, pid: info?.pid || null };
}

/** 有任务在执行时不停止，返回 null。 */
async function stopAndReport(argv) {
  const result = await stopService({ force: argv.includes("--force") });
  if (result.status !== "busy") return result;
  process.stderr.write(`Bridge 正在执行 ${result.activeTasks} 个任务，没有停止。请等任务结束，或加 --force 强制停止。\n`);
  process.exitCode = 1;
  return null;
}

async function printStatus() {
  const info = await getServiceInfo();
  if (info) {
    process.stdout.write(`${JSON.stringify(info)}\n`);
    return true;
  }
  process.stdout.write(`${JSON.stringify({ status: "not running", url: serviceUrl() })}\n`);
  return false;
}

function printUsage() {
  process.stdout.write([
    "Usage: gecho-bridge-server <start|status|stop|restart|install|uninstall|startup-status|allow-extension>",
    "",
    "  start    Start the standalone local Bridge service",
    "  status   Print Bridge health and scheduler status",
    "  stop     Stop the local Bridge service (refused while tasks run; add --force to stop anyway)",
    "  restart  Restart the local Bridge service (same rule as stop)",
    "  install  Install a user-level login startup entry",
    "  uninstall Remove the user-level login startup entry",
    "  startup-status  Print login startup configuration status",
    "  allow-extension <id>  Let an unpacked development build of the extension connect",
    ""
  ].join("\n"));
}

async function main(argv = process.argv.slice(2)) {
  const command = String(argv[0] || "start").trim().toLowerCase();
  if (command === "status") {
    const running = await printStatus();
    process.exitCode = running ? 0 : 1;
    return;
  }
  if (command === "start") {
    process.stdout.write(`${JSON.stringify(await startService())}\n`);
    return;
  }
  if (command === "stop") {
    const stopped = await stopAndReport(argv);
    if (stopped) process.stdout.write(`${JSON.stringify(stopped)}\n`);
    return;
  }
  if (command === "restart") {
    if (!(await stopAndReport(argv))) return;
    process.stdout.write(`${JSON.stringify(await startService())}\n`);
    return;
  }
  if (command === "install") {
    process.stdout.write(`${JSON.stringify(installStartup())}\n`);
    return;
  }
  if (command === "uninstall") {
    process.stdout.write(`${JSON.stringify(uninstallStartup())}\n`);
    return;
  }
  if (command === "startup-status") {
    const status = getStartupStatus();
    process.stdout.write(`${JSON.stringify(status)}\n`);
    process.exitCode = status.configured ? 0 : 1;
    return;
  }
  if (command === "allow-extension") {
    process.stdout.write(`${JSON.stringify(allowDevExtension(expectedDataDir(), argv[1]))}\n`);
    return;
  }
  printUsage();
  process.exitCode = 2;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`gecho-bridge-server: ${error.message || error}`);
    process.exitCode = 1;
  });
}

module.exports = {
  getServiceInfo,
  main,
  startService,
  stopService
};
