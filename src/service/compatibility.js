"use strict";

// 多个宿主可能各带一份 Bridge，但端口只有一个。这里决定直接使用正在运行的服务，还是换成自己的。
// 能否使用只看协议版本；只有新版替换旧版，避免不同版本互相关闭。

const path = require("node:path");

const SERVICE_PROTOCOL_VERSION = 2;

function parseVersion(version) {
  const [release, ...prerelease] = String(version || "").split("+")[0].split("-");
  return { release: release.split(".").map((part) => Number(part) || 0), prerelease: prerelease.join("-") };
}

/** 大于 0 表示 a 更新；预发布版早于同号正式版。 */
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    const difference = (left.release[i] || 0) - (right.release[i] || 0);
    if (difference) return difference;
  }
  if (left.prerelease === right.prerelease) return 0;
  if (!left.prerelease) return 1;
  if (!right.prerelease) return -1;
  return left.prerelease.localeCompare(right.prerelease, "en", { numeric: true });
}

const samePath = (a, b) => Boolean(a && b) && path.resolve(String(a)) === path.resolve(String(b));

/** 同一协议下，自己的服务是否更合适。dataDir 只在用户明确设置时传入。 */
function isOutdated(info, own) {
  const difference = compareVersions(own.version, info.packageVersion);
  if (difference !== 0) return difference > 0;
  if (own.dataDir && info.dataDir && !samePath(own.dataDir, info.dataDir)) return true;
  // 同一份文件在服务启动后改过，常见于开发和原地升级。别处安装的副本不比较时间。
  return samePath(own.servicePath, info.servicePath) && own.sourceMtimeMs > Number(info.startedAt || 0) + 1000;
}

/**
 * 返回 start（没有服务）、use（直接使用）、replace（换成自己的）、
 * wait（必须更换但正在执行任务）或 upgrade（对方协议更新，应升级自己）。
 * 旧服务不报告任务数，按空闲处理。
 */
function planService(info, own) {
  if (!info) return "start";
  const protocol = Number(info.serviceProtocolVersion || 0);
  if (protocol > SERVICE_PROTOCOL_VERSION) return "upgrade";
  const busy = Number(info.activeTasks || 0) > 0;
  if (protocol < SERVICE_PROTOCOL_VERSION) return busy ? "wait" : "replace";
  return !busy && isOutdated(info, own) ? "replace" : "use";
}

module.exports = { SERVICE_PROTOCOL_VERSION, compareVersions, planService };
